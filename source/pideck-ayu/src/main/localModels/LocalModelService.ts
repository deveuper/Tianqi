import { spawn, type ChildProcess } from "node:child_process";
import { basename, join, resolve } from "node:path";
import { mkdirSync } from "node:fs";
import type { LocalModelConfig, LocalModelProfile, LocalModelsState, LocalRuntimeCapabilities, LocalRuntimeInspection, LocalRuntimeStatus } from "../../shared/types/localModels";
import { LocalModelStore } from "./LocalModelStore";
import { LocalLmStudioRuntime } from "./LocalLmStudioRuntime";
import { LocalRuntimeInstaller } from "./LocalRuntimeInstaller";
import { absolutePath, endpointFor, profileId, record, text, validateProfile } from "./localModelValidation";
import { assertExecutable, assertModelFile, assertRouterSource, assertPortFree, discoverExecutables, runExecutable, stopOwnedChild, localRuntimeEnvironment } from "./localModelProcesses";
import { llamaArgs, parseCapabilities } from "./localModelCommand";
import { inspectEndpoint, localJson, ollamaEndpoint } from "./localModelHttp";

interface OwnedRuntime {
	child: ChildProcess;
	status: LocalRuntimeStatus;
	abort: AbortController;
}
export class LocalModelService {
	private owned = new Map<string, OwnedRuntime>();
	private operations = new Map<string, AbortController>();
	private launching = new Set<string>();
	private starts = new Map<string, Promise<LocalRuntimeStatus>>();
	private disposed = false;
	private installBusy = false;
	readonly store: LocalModelStore;
	readonly installer: LocalRuntimeInstaller;
	readonly lmstudio: LocalLmStudioRuntime;
	constructor(
		readonly root: string,
		private readonly dependencies = { spawn, run: runExecutable, inspect: inspectEndpoint, portFree: assertPortFree },
		fetcher: typeof fetch = fetch,
	) {
		this.store = new LocalModelStore(join(root, "config.json"));
		this.installer = new LocalRuntimeInstaller(join(root, "runtimes", "llamacpp"), fetcher);
		this.lmstudio = new LocalLmStudioRuntime(this.dependencies.run);
	}
	getState(): LocalModelsState {
		const config = this.store.get();
		return { config, runtimes: config.profiles.map((profile) => this.status(profile)) };
	}
	private status(profile: LocalModelProfile): LocalRuntimeStatus {
		return this.lmstudio.runtimes.get(profile.id)?.status ?? this.owned.get(profile.id)?.status ?? { profileId: profile.id, state: "stopped", owned: false, endpoint: endpointFor(profile), log: "" };
	}
	private profile(id: string): LocalModelProfile {
		const profile = this.store.get().profiles.find((item) => item.id === profileId(id));
		if (!profile) throw new Error("本地模型配置不存在");
		return profile;
	}
	private requireEnabled(): void {
		if (this.disposed || !this.store.get().enabled) throw new Error("请先启用本地模型模块");
	}
	async setEnabled(enabled: boolean): Promise<LocalModelsState> {
		if (typeof enabled !== "boolean") throw new Error("无效的启用状态");
		const config = this.store.get();
		config.enabled = enabled;
		this.store.save(config);
		if (!enabled) {
			for (const operation of this.operations.values()) operation.abort();
			await Promise.allSettled(this.starts.values());
			await Promise.all([...this.owned.keys(), ...this.lmstudio.runtimes.keys()].map((id) => this.stop(id)));
		}
		return this.getState();
	}
	saveProfile(input: unknown): LocalModelsState {
		const profile = validateProfile(input);
		if (this.status(profile).owned || this.launching.has(profile.id) || this.operations.has(profile.id)) throw new Error("请先停止运行时及模型操作再修改配置");
		const config = this.store.get();
		const index = config.profiles.findIndex((item) => item.id === profile.id);
		if (index >= 0) config.profiles[index] = profile;
		else {
			if (config.profiles.length >= 100) throw new Error("本地模型配置数量超限");
			config.profiles.push(profile);
		}
		this.store.save(config);
		return this.getState();
	}
	async removeProfile(id: string): Promise<LocalModelsState> {
		profileId(id);
		if (this.status(this.profile(id)).owned || this.launching.has(id) || this.operations.has(id)) throw new Error("请先停止运行时及模型操作再移除配置");
		const config = this.store.get();
		config.profiles = config.profiles.filter((item) => item.id !== id);
		this.store.save(config);
		return this.getState();
	}
	discover(manual?: string) {
		const pointer = this.store.get().managedRuntime;
		return discoverExecutables(pointer ? this.installer.resolveVersion(pointer.current) : undefined, manual ? absolutePath(manual, "EXE 路径") : undefined);
	}
	async probe(executable: string, signal?: AbortSignal): Promise<LocalRuntimeCapabilities> {
		absolutePath(executable, "EXE 路径");
		assertExecutable(executable);
		try {
			return parseCapabilities(executable, await this.dependencies.run(executable, ["--help"], signal, 20000));
		} catch (error) {
			throw new Error(`运行时能力探测失败：${error instanceof Error ? error.message : String(error)}`);
		}
	}
	async probeRequest(executable: string, id = "probe"): Promise<LocalRuntimeCapabilities> {
		this.requireEnabled();
		profileId(id);
		if (this.operations.has(id)) throw new Error("已有操作进行中");
		const abort = new AbortController();
		this.operations.set(id, abort);
		try {
			return await this.probe(executable, abort.signal);
		} finally {
			if (this.operations.get(id) === abort) this.operations.delete(id);
		}
	}
	async start(id: string): Promise<LocalRuntimeStatus> {
		if (this.starts.has(id)) throw new Error("此运行时已在启动或运行");
		const starting = this.startRuntime(id);
		this.starts.set(id, starting);
		try {
			return await starting;
		} finally {
			if (this.starts.get(id) === starting) this.starts.delete(id);
		}
	}
	private async startRuntime(id: string): Promise<LocalRuntimeStatus> {
		this.requireEnabled();
		const profile = this.profile(id);
		if (this.launching.has(id) || this.status(profile).owned || this.operations.has(id)) throw new Error("此运行时已在启动或运行");
		if (profile.engine === "lmstudio" && profile.lmstudioMode === "headless") return this.startLmStudio(profile);
		if (!["llamacpp", "ollama"].includes(profile.engine)) throw new Error("此引擎使用外部服务连接；请在 LM Studio 或原程序中管理服务，应用不会接管外部进程");
		if (profile.baseUrl) throw new Error("外部地址配置仅用于连接；清除地址后可启动本地运行时");
		const executable = profile.executablePath ?? (profile.engine === "llamacpp" && this.store.get().managedRuntime ? this.installer.resolveVersion(this.store.get().managedRuntime!.current) : "");
		assertExecutable(executable);
		this.launching.add(id);
		const abort = new AbortController();
		this.operations.set(id, abort);
		let runtime: OwnedRuntime | undefined;
		try {
			await this.dependencies.portFree(profile.port);
			let args: string[];
			const env = localRuntimeEnvironment();
			if (profile.engine === "llamacpp") {
				if (profile.llamaMode === "router") assertRouterSource(profile.modelsDirectory, profile.modelsPresetPath);
				else {
					assertModelFile(profile.modelPath ?? "");
					if (profile.mmprojPath) assertModelFile(profile.mmprojPath);
					if (profile.parameters.draftModelPath) assertModelFile(profile.parameters.draftModelPath);
				}
				args = llamaArgs(profile, await this.probe(executable, abort.signal));
				// Do not inherit ambient flags which can alter bind/auth/tools/remote model behavior.
				for (const key of Object.keys(env)) if (/^LLAMA_(?:ARG|SERVER|CACHE|MODELS)/.test(key)) delete env[key];
				if (profile.llamaMode === "router") {
					const cache = join(this.root, "llama-cache");
					mkdirSync(cache, { recursive: true });
					env.LLAMA_CACHE = cache;
				}
			} else {
				args = ["serve"];
				env.OLLAMA_HOST = `127.0.0.1:${profile.port}`;
				env.OLLAMA_NO_CLOUD = "1";
				const ollamaRoot = join(this.root, "ollama");
				mkdirSync(ollamaRoot, { recursive: true });
				env.OLLAMA_MODELS = join(ollamaRoot, "models");
				env.HOME = ollamaRoot;
				env.USERPROFILE = ollamaRoot;
				delete env.OLLAMA_ORIGINS;
			}
			if (abort.signal.aborted || this.disposed || !this.store.get().enabled) throw new Error("启动已取消");
			const child = this.dependencies.spawn(executable, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"], env });
			runtime = { child, abort, status: { profileId: id, state: "starting", owned: true, pid: child.pid, endpoint: endpointFor(profile), log: "" } };
			const current = runtime;
			this.owned.set(id, runtime);
			const append = (chunk: Buffer) => {
				current.status.log = (current.status.log + chunk.toString("utf8").replace(/\x1b\[[0-9;]*m/g, "")).slice(-12000);
			};
			child.stdout?.on("data", append);
			child.stderr?.on("data", append);
			child.once("error", (error) => {
				current.status.state = "error";
				current.status.error = error.message;
				current.status.owned = false;
				abort.abort();
			});
			child.once("close", (code) => {
				current.status.owned = false;
				current.status.pid = undefined;
				if (current.status.state !== "stopped") {
					current.status.state = code === 0 ? "stopped" : "error";
					current.status.error = code === 0 ? undefined : `进程退出 ${code}；${current.status.log.slice(-2000)}`;
				}
				abort.abort();
			});
			const deadline = Date.now() + 120000;
			while (!abort.signal.aborted && Date.now() < deadline) {
				const inspection = await this.dependencies.inspect(profile, abort.signal);
				if (inspection.reachable && current.status.owned && !abort.signal.aborted) {
					current.status.state = "running";
					return { ...current.status };
				}
				await new Promise<void>((resolve) => {
					const timer = setTimeout(done, 500);
					function done() {
						clearTimeout(timer);
						abort.signal.removeEventListener("abort", done);
						resolve();
					}
					abort.signal.addEventListener("abort", done, { once: true });
					if (abort.signal.aborted) done();
				});
			}
			if (abort.signal.aborted) throw new Error("启动已取消或进程已退出");
			throw new Error("模型服务在 120 秒内未就绪，可查看日志后重试");
		} catch (error) {
			if (runtime) {
				const wasStopped = runtime.status.state === "stopped";
				runtime.status.error = String(error instanceof Error ? error.message : error);
				if (runtime.status.owned) await this.stop(id);
				runtime.status.state = wasStopped ? "stopped" : "error";
			}
			throw error;
		} finally {
			this.launching.delete(id);
			if (this.operations.get(id) === abort) this.operations.delete(id);
		}
	}
	async stop(id: string): Promise<LocalRuntimeStatus> {
		profileId(id);
		this.operations.get(id)?.abort();
		if (this.lmstudio.runtimes.has(id)) return (await this.lmstudio.stop(id))!;
		const runtime = this.owned.get(id);
		if (!runtime?.status.owned) return runtime ? { ...runtime.status } : { ...this.status(this.profile(id)) };
		runtime.abort.abort();
		runtime.status.state = "stopped";
		await stopOwnedChild(runtime.child);
		runtime.status.owned = false;
		runtime.status.pid = undefined;
		return { ...runtime.status };
	}
	private async startLmStudio(profile: LocalModelProfile): Promise<LocalRuntimeStatus> {
		if (profile.baseUrl) throw new Error("请清除外部地址后启动 LM Studio 后台服务");
		const abort = new AbortController();
		this.launching.add(profile.id);
		this.operations.set(profile.id, abort);
		try {
			await this.dependencies.portFree(profile.port);
			const status = await this.lmstudio.start(profile, abort.signal);
			if (abort.signal.aborted || this.disposed || !this.store.get().enabled) throw new Error("启动已取消");
			const inspection = await this.dependencies.inspect(profile, abort.signal);
			if (!inspection.reachable) throw new Error(inspection.error ?? "LM Studio 后台服务未就绪");
			status.state = "running";
			return { ...status };
		} catch (error) {
			await this.lmstudio.stop(profile.id);
			throw error;
		} finally {
			this.launching.delete(profile.id);
			if (this.operations.get(profile.id) === abort) this.operations.delete(profile.id);
		}
	}
	cancel(id: string): void {
		if (id !== "install") profileId(id);
		this.operations.get(id)?.abort();
		const runtime = this.owned.get(id);
		if (runtime?.status.owned)
			void this.stop(id).catch((error) => {
				runtime.status.state = "error";
				runtime.status.error = String(error);
			});
	}
	async inspect(id: string): Promise<LocalRuntimeInspection> {
		this.requireEnabled();
		const profile = this.profile(id);
		if (this.operations.has(id)) throw new Error("已有操作进行中");
		const abort = new AbortController();
		this.operations.set(id, abort);
		try {
			return await this.inspectProfile(profile, abort.signal);
		} finally {
			if (this.operations.get(id) === abort) this.operations.delete(id);
		}
	}
	private async inspectProfile(profile: LocalModelProfile, signal: AbortSignal): Promise<LocalRuntimeInspection> {
		const http = await this.dependencies.inspect(profile, signal);
		if (profile.engine !== "lmstudio" || !http.reachable || !profile.executablePath || basename(profile.executablePath).toLowerCase() !== "lms.exe") return http;
		try {
			const raw: unknown = JSON.parse(await this.dependencies.run(profile.executablePath, ["ls", "--json"], signal, 15000));
			const items = Array.isArray(raw) ? raw : record(raw) && Array.isArray(raw.models) ? raw.models : [];
			const ps: unknown = JSON.parse(await this.dependencies.run(profile.executablePath, ["ps", "--json"], signal, 15000));
			const running = Array.isArray(ps) ? ps : record(ps) && Array.isArray(ps.models) ? ps.models : [];
			const loaded = new Set(running.filter(record).flatMap((item) => [item.modelKey, item.model_key, item.path, item.identifier, item.id].filter((value) => typeof value === "string")));
			return {
				...http,
				models: items
					.filter(record)
					.map((item) => {
						const id = String(item.modelKey ?? item.model_key ?? item.path ?? item.id ?? "");
						return { id, name: String(item.displayName ?? item.name ?? id), loaded: loaded.has(id), size: typeof item.sizeBytes === "number" ? item.sizeBytes : undefined };
					})
					.filter((item) => item.id),
			};
		} catch (error) {
			if (signal.aborted) throw error;
			return { ...http, error: `LM Studio 模型清单读取失败：${String(error)}` };
		}
	}
	async modelAction(id: string, model: string, action: "load" | "unload"): Promise<LocalRuntimeInspection> {
		this.requireEnabled();
		const profile = this.profile(id);
		text(model, "模型名称", 512);
		if (model.startsWith("-") || !["load", "unload"].includes(action)) throw new Error("无效模型操作");
		if (this.operations.has(id) || this.launching.has(id)) throw new Error("此配置已有操作进行中");
		const abort = new AbortController();
		this.operations.set(id, abort);
		try {
			if (profile.engine === "llamacpp" && profile.llamaMode === "router") {
				const runtime = this.owned.get(id);
				if (!runtime?.status.owned || runtime.status.state !== "running" || profile.baseUrl) throw new Error("模型操作仅支持本应用正在运行的 llama.cpp 路由");
				const inspection = await this.dependencies.inspect(profile, abort.signal);
				if (!inspection.reachable || !inspection.models.some((item) => item.id === model)) throw new Error("请选择路由清单中的模型");
				const response = await localJson(`${new URL(endpointFor(profile)).origin}/models/${action}`, { model }, abort.signal, 120000);
				if (!record(response) || response.success !== true) throw new Error("路由未确认模型操作成功");
				const deadline = Date.now() + 120000;
				while (!abort.signal.aborted && Date.now() < deadline) {
					const current = await this.dependencies.inspect(profile, abort.signal);
					if (current.reachable && current.models.find((item) => item.id === model)?.loaded === (action === "load")) return current;
					if (!runtime.status.owned) throw new Error("路由进程已退出");
					await new Promise<void>((resolve) => {
						const timer = setTimeout(done, 300);
						function done() {
							clearTimeout(timer);
							abort.signal.removeEventListener("abort", done);
							resolve();
						}
						abort.signal.addEventListener("abort", done, { once: true });
						if (abort.signal.aborted) done();
					});
				}
				throw new Error(abort.signal.aborted ? "模型操作已取消" : "模型状态在 120 秒内未达到目标，请查看运行日志");
			} else if (profile.engine === "ollama") {
				await localJson(
					ollamaEndpoint(profile, "generate"),
					{
						model,
						stream: false,
						keep_alive: action === "unload" ? 0 : "10m",
						options: { num_ctx: profile.parameters.contextSize, temperature: profile.parameters.temperature, top_p: profile.parameters.topP, top_k: profile.parameters.topK, min_p: profile.parameters.minP, repeat_penalty: profile.parameters.repeatPenalty, seed: profile.parameters.seed },
					},
					abort.signal,
					120000,
				);
			} else if (profile.engine === "lmstudio") {
				if (!(await this.dependencies.inspect(profile, abort.signal)).reachable) throw new Error("请先在 LM Studio 中启动本地服务");
				if (!profile.executablePath || basename(profile.executablePath).toLowerCase() !== "lms.exe") throw new Error("请先选择 LM Studio 的 lms.exe");
				const owned = profile.lmstudioMode === "headless" && (await this.lmstudio.owns(id, abort.signal));
				if (profile.lmstudioMode === "headless" && !owned) throw new Error("请先启动由本应用管理的 LM Studio 后台服务");
				const url = new URL(endpointFor(profile));
				if (url.hostname !== "127.0.0.1" || (!owned && url.port && url.port !== "1234")) throw new Error("LM Studio CLI 模型管理仅支持默认本地实例 127.0.0.1:1234");
				const args = [action, model];
				if (action === "load" && profile.parameters.contextSize) args.push("--context-length", String(profile.parameters.contextSize));
				await this.dependencies.run(profile.executablePath, args, abort.signal, 120000);
			} else throw new Error("此服务使用启动/停止或原程序管理模型");
			return await this.inspectProfile(profile, abort.signal);
		} finally {
			if (this.operations.get(id) === abort) this.operations.delete(id);
		}
	}
	async getReleases() {
		this.requireEnabled();
		if (this.operations.has("releases")) throw new Error("发行查询正在进行");
		const abort = new AbortController();
		this.operations.set("releases", abort);
		const timer = setTimeout(() => abort.abort(), 15000);
		try {
			return await this.installer.releases(abort.signal);
		} finally {
			clearTimeout(timer);
			this.operations.delete("releases");
		}
	}
	async installRuntime(tag: string, asset: string): Promise<LocalModelsState> {
		this.requireEnabled();
		text(tag, "版本", 100);
		text(asset, "发行包", 200);
		this.assertManagedProfilesIdle(this.store.get());
		if (this.installBusy) throw new Error("安装正在进行");
		this.installBusy = true;
		const abort = new AbortController();
		this.operations.set("install", abort);
		const timeout = setTimeout(() => abort.abort(), 10 * 60 * 1000);
		try {
			const key = await this.installer.install(tag, asset, (path) => this.probe(path, abort.signal), abort.signal);
			const config = this.store.get();
			if (abort.signal.aborted || !config.enabled || this.disposed) throw new Error("安装已取消");
			this.activateManagedRuntime(config, key);
			return this.getState();
		} finally {
			clearTimeout(timeout);
			this.operations.delete("install");
			this.installBusy = false;
		}
	}
	rollbackRuntime(): LocalModelsState {
		this.requireEnabled();
		if (this.installBusy) throw new Error("请先停止安装操作");
		const config = this.store.get();
		const previous = config.managedRuntime?.previous;
		if (!previous) throw new Error("没有可回退的托管版本");
		this.installer.resolveVersion(previous);
		this.activateManagedRuntime(config, previous);
		return this.getState();
	}
	private managedProfiles(config: LocalModelConfig): LocalModelProfile[] {
		const current = config.managedRuntime?.current;
		const executable = current ? this.installer.resolveVersion(current) : undefined;
		const normalize = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
		return config.profiles.filter((profile) => profile.engine === "llamacpp" && ((!profile.executablePath && !profile.baseUrl) || (executable && profile.executablePath && normalize(profile.executablePath) === normalize(executable))));
	}
	private assertManagedProfilesIdle(config: LocalModelConfig): LocalModelProfile[] {
		const profiles = this.managedProfiles(config);
		if (profiles.some((profile) => this.launching.has(profile.id) || this.operations.has(profile.id) || this.owned.get(profile.id)?.status.owned)) throw new Error("请先停止受管运行时及其配置操作，再升级或回退");
		return profiles;
	}
	private activateManagedRuntime(config: LocalModelConfig, key: string): void {
		const profiles = this.assertManagedProfilesIdle(config);
		const executable = this.installer.resolveVersion(key);
		if (config.managedRuntime?.current === key) return;
		for (const profile of profiles) if (profile.executablePath) profile.executablePath = executable;
		config.managedRuntime = { current: key, previous: config.managedRuntime?.current };
		this.store.save(config);
	}
	async dispose(): Promise<void> {
		this.disposed = true;
		for (const abort of this.operations.values()) abort.abort();
		await Promise.allSettled(this.starts.values());
		await Promise.all([...this.owned.keys(), ...this.lmstudio.runtimes.keys()].map((id) => this.stop(id)));
	}
}
