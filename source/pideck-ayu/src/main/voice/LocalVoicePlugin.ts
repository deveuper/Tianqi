import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import type { LocalVoicePluginAction, LocalVoicePluginStatus, VoiceTranscriptionPublicConfig, VoiceTranscriptionRequest, VoiceTranscriptionResult } from "../../shared/types/voiceTranscription";

// Fixed upstream revisions and hashes from DSH's published SenseVoice asset manifest.
const MODEL_ROOT = "https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07/";
const ASSETS = {
	int8: { name: "model.int8.onnx", bytes: 239233841, sha256: "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51" },
	fp32: { name: "model.onnx", bytes: 937617178, sha256: "977016bd9c79f9eb343430b5cc305e07ab64d5212dff41b0dcfa1694bee9a8cb" },
	tokens: { name: "tokens.txt", bytes: 315894, sha256: "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc" },
} as const;

/** Optional speech plugin lifecycle. No model download or native load on construction. */
export class LocalVoicePlugin {
	private operation: Promise<void> | null = null;
	private controller: AbortController | null = null;
	private readonly recognitions = new Set<AbortController>();
	private readonly running = new Set<Promise<string>>();
	private readonly verifiedFiles = new Map<string, { stamp: string; valid: Promise<boolean> }>();
	private downloadedBytes = 0;
	private totalBytes = 0;
	private error: LocalVoicePluginStatus["error"];
	private readonly directory: string;
	private readonly modelDirectory: string;

	constructor(private readonly deps: { home: string; nodePath: string; npmCliPath: string; getConfig: () => Promise<VoiceTranscriptionPublicConfig>; log: (message: string, details?: Record<string, unknown>) => void }) {
		if (!isAbsolute(deps.home)) throw new Error("Local voice home must be absolute");
		this.directory = join(deps.home, "packages", "piagent-local-voice");
		this.modelDirectory = join(deps.home, "cache", "local-voice");
	}

	async getStatus(config?: VoiceTranscriptionPublicConfig): Promise<LocalVoicePluginStatus> {
		const selected = config ?? (await this.deps.getConfig());
		const paths = this.modelPaths(selected);
		const installed = existsSync(join(this.directory, "node_modules", "sherpa-onnx-node", "sherpa-onnx.js")) && ["package.json", "sherpa-onnx.node", "onnxruntime.dll"].every((file) => existsSync(join(this.directory, "node_modules", "sherpa-onnx-win-x64", file))) && existsSync(join(this.directory, "worker.mjs"));
		let ready = false;
		if (installed && paths) {
			const files = await Promise.all([stat(paths.model).catch(() => null), stat(paths.tokens).catch(() => null)]);
			ready = Boolean(files[0]?.isFile() && files[1]?.isFile() && files[0].size > 0 && files[1].size > 0);
			if (ready && selected.localModel !== "custom") ready = (await Promise.all([this.verified(paths.model, ASSETS[selected.localModel === "fp32" ? "fp32" : "int8"]), this.verified(paths.tokens, ASSETS.tokens)])).every(Boolean);
		}
		return { installed, ready, ...(installed ? { version: "1.0.0 / sherpa-onnx 1.13.8" } : {}), busy: Boolean(this.operation), downloadedBytes: this.downloadedBytes, totalBytes: this.totalBytes, ...(this.error ? { error: this.error } : {}), modelDirectory: this.modelDirectory };
	}

	async manage(action: LocalVoicePluginAction): Promise<LocalVoicePluginStatus> {
		if (action === "cancel" || action === "uninstall") {
			this.controller?.abort();
			for (const controller of this.recognitions) controller.abort();
			await this.operation;
			await Promise.allSettled([...this.running]);
			if (action === "uninstall") await rm(join(this.directory, "node_modules"), { recursive: true, force: true });
			return this.getStatus();
		}
		if (this.operation) return this.getStatus();
		this.error = undefined;
		this.downloadedBytes = 0;
		this.totalBytes = 0;
		const controller = new AbortController();
		this.controller = controller;
		this.operation = (async () => {
			if (action === "install" || action === "update") {
				if (!existsSync(join(this.directory, "worker.mjs")) || !existsSync(join(this.directory, "package.json"))) throw new Error("pluginMissing");
				await this.run(this.deps.nodePath, [this.deps.npmCliPath, "install", "--prefix", this.directory, "--ignore-scripts", "--omit=dev", "--omit=optional", "--no-audit", "--no-fund"], controller.signal);
			} else {
				const config = await this.deps.getConfig();
				if (!(await this.getStatus(config)).installed) throw new Error("pluginMissing");
				if (config.localModel === "custom") {
					if (!(await this.getStatus(config)).ready) throw new Error("modelMissing");
					return;
				}
				const model = ASSETS[config.localModel === "fp32" ? "fp32" : "int8"];
				this.totalBytes = model.bytes + ASSETS.tokens.bytes;
				await mkdir(this.modelDirectory, { recursive: true });
				for (const asset of [model, ASSETS.tokens]) await this.download(asset, controller.signal);
			}
		})()
			.catch((error: unknown) => {
				const code = error instanceof Error ? error.message : "";
				this.error = controller.signal.aborted ? "cancelled" : code === "pluginMissing" || code === "modelMissing" || code === "integrity" || code === "network" ? code : "installFailed";
				this.deps.log("local voice setup failed", { error: this.error });
			})
			.finally(() => {
				this.operation = null;
				this.controller = null;
			});
		return this.getStatus();
	}

	async transcribe(input: VoiceTranscriptionRequest, config: VoiceTranscriptionPublicConfig, signal: AbortSignal): Promise<VoiceTranscriptionResult> {
		if (config.localEnabled === false || !(await this.getStatus(config)).ready) return { ok: false, error: "localUnavailable" };
		if (input.mimeType.split(";", 1)[0] !== "audio/wav") return { ok: false, error: "invalidRequest" };
		const paths = this.modelPaths(config);
		if (!paths) return { ok: false, error: "localUnavailable" };
		const controller = new AbortController();
		const abort = () => controller.abort();
		signal.addEventListener("abort", abort, { once: true });
		this.recognitions.add(controller);
		if (signal.aborted) controller.abort();
		try {
			const output = await this.run(this.deps.nodePath, [join(this.directory, "worker.mjs")], controller.signal, JSON.stringify({ model: paths.model, tokens: paths.tokens, language: config.language || "auto", audio: Buffer.from(input.audio).toString("base64") }));
			const result: unknown = JSON.parse(output);
			const text = result && typeof result === "object" ? Reflect.get(result, "text") : undefined;
			return typeof text === "string" && text.trim() && text.length < 100_000 ? { ok: true, text: text.trim() } : { ok: false, error: "empty" };
		} catch {
			return { ok: false, error: controller.signal.aborted ? "cancelled" : "localFailed" };
		} finally {
			signal.removeEventListener("abort", abort);
			this.recognitions.delete(controller);
		}
	}

	dispose(): void {
		this.controller?.abort();
		for (const controller of this.recognitions) controller.abort();
	}

	private modelPaths(config: VoiceTranscriptionPublicConfig): { model: string; tokens: string } | null {
		if (config.localModel === "custom") return config.localModelPath && config.localTokensPath && isAbsolute(config.localModelPath) && isAbsolute(config.localTokensPath) ? { model: config.localModelPath, tokens: config.localTokensPath } : null;
		return { model: join(this.modelDirectory, ASSETS[config.localModel === "fp32" ? "fp32" : "int8"].name), tokens: join(this.modelDirectory, ASSETS.tokens.name) };
	}

	private async download(asset: { name: string; bytes: number; sha256: string }, signal: AbortSignal): Promise<void> {
		const destination = join(this.modelDirectory, asset.name);
		if (await this.verified(destination, asset)) {
			this.downloadedBytes += asset.bytes;
			return;
		}
		const path = new URL(`${MODEL_ROOT}${asset.name}`).pathname;
		const urls = ["https://huggingface.co", "https://hf-mirror.com"].map((origin) => `${origin}${path}`);
		const probes = urls.map(async (url) => {
			const response = await fetch(url, { method: "HEAD", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]) });
			await response.body?.cancel();
			if (!response.ok) throw new Error("network");
			return url;
		});
		const preferred = await Promise.any(probes).catch(() => urls[0]);
		await Promise.allSettled(probes);
		let response: Response | undefined;
		for (const url of [preferred, ...urls.filter((url) => url !== preferred)]) {
			if (signal.aborted) throw new Error("cancelled");
			try {
				const candidate = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(3_600_000)]) });
				if (candidate.ok && candidate.body) {
					response = candidate;
					break;
				}
				await candidate.body?.cancel();
			} catch {
				/* Try the other fixed source with the same required digest. */
			}
		}
		if (!response?.body) throw new Error("network");
		const partial = `${destination}.part`;
		const output = await open(partial, "w");
		try {
			const hash = createHash("sha256");
			let bytes = 0;
			// Node 22 fetch streams are async iterable; the main-process DOM typings omit that mixin.
			for await (const chunk of response.body as ReadableStream<Uint8Array> & AsyncIterable<Uint8Array>) {
				if (signal.aborted) throw new Error("cancelled");
				bytes += chunk.byteLength;
				if (bytes > asset.bytes) throw new Error("integrity");
				hash.update(chunk);
				await output.write(chunk);
				this.downloadedBytes += chunk.byteLength;
			}
			if (bytes !== asset.bytes || hash.digest("hex") !== asset.sha256) throw new Error("integrity");
			await output.close();
			await rename(partial, destination);
		} catch (error) {
			if (signal.aborted) throw new Error("cancelled");
			if (error instanceof Error && error.message === "integrity") throw error;
			throw new Error("network");
		} finally {
			await output.close().catch(() => undefined);
			await rm(partial, { force: true });
		}
	}

	private async verified(path: string, expected: { bytes: number; sha256: string }): Promise<boolean> {
		const file = await stat(path).catch(() => null);
		if (!file?.isFile() || file.size !== expected.bytes) return false;
		const stamp = `${file.size}:${file.mtimeMs}:${file.ctimeMs}:${expected.sha256}`;
		const previous = this.verifiedFiles.get(path);
		if (previous?.stamp === stamp) return previous.valid;
		const valid = (async () => {
			const hash = createHash("sha256");
			for await (const chunk of createReadStream(path)) hash.update(chunk);
			return hash.digest("hex") === expected.sha256;
		})().catch(() => false);
		this.verifiedFiles.set(path, { stamp, valid });
		return valid;
	}

	private run(executable: string, args: string[], signal: AbortSignal, input?: string): Promise<string> {
		const pending = new Promise<string>((resolve, reject) => {
			const env: NodeJS.ProcessEnv = {};
			for (const [name, value] of Object.entries(process.env)) if (/^(SystemRoot|WINDIR|ComSpec|PATHEXT|PATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE)$/i.test(name)) env[name] = value;
			env.TEMP = env.TMP = join(this.deps.home, "tmp");
			env.npm_config_cache = join(this.deps.home, "cache", "npm");
			env.npm_config_registry = "https://registry.npmjs.org";
			const child = spawn(executable, args, { cwd: this.directory, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"], signal, env });
			let output = "";
			let processError: Error | undefined;
			child.stdout.on("data", (chunk: Buffer) => {
				output += chunk.toString("utf8");
				if (output.length > 128 * 1024) {
					child.kill();
					processError = new Error("Output too large");
				}
			});
			child.stderr.on("data", () => {});
			child.stdin.on("error", () => {});
			child.once("error", (error) => {
				processError = error;
			});
			child.once("close", (code) => (processError ? reject(processError) : code === 0 ? resolve(output) : reject(new Error("Local voice process failed"))));
			child.stdin.end(input);
		});
		this.running.add(pending);
		void pending.then(
			() => this.running.delete(pending),
			() => this.running.delete(pending),
		);
		return pending;
	}
}
