import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
const SUPPORTED_VERSION = "0.5.1";
const ORIGINAL_SHA256 = "d641c6bfde41271ba867b51a3c7c4891f9769d9fc2caf9227331c130e19e0570";
const PATCHED_SHA256 = "2522b75fc584fbbfb0d3f92e4db24b92238097d0bcb524690d87ef24a8530f6a";
const hash = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

// Pi DeveAgent local lifecycle repair. Package remains independent and keeps its version.
const replacement = `// Pi DeveAgent local patch: computer-helper-lifecycle-v1 (upstream 0.5.1 only).
export class WindowsHelperClient {
	private installChecked = false;
	private child?: ChildProcessWithoutNullStreams;
	private buffer = "";
	private pending = new Map<string, Pending<unknown>>();

	private stopChild(child: ChildProcessWithoutNullStreams, error: Error): void {
		if (this.child !== child) return;
		this.child = undefined;
		this.buffer = "";
		for (const pending of this.pending.values()) { pending.cleanup(); pending.reject(error); }
		this.pending.clear();
		child.stdin.destroy();
		child.stdout.destroy();
		child.stderr.destroy();
		child.kill("SIGTERM");
		child.unref();
	}

	dispose(): void {
		if (this.child) this.stopChild(this.child, new Error("Windows helper closed because the Pi session ended."));
	}

	async ensureInstalled(signal?: AbortSignal): Promise<void> {
		if (signal?.aborted) throw new Error("Operation aborted.");
		if ((await isExecutable(WINDOWS_HELPER_PATH)) && this.installChecked) return;
		await runProcess(process.execPath, [SETUP_HELPER_SCRIPT, "--platform", "windows", "--runtime"], HELPER_SETUP_TIMEOUT_MS, signal, { ...process.env, ELECTRON_RUN_AS_NODE: "1", BUN_BE_BUN: "1" });
		this.installChecked = true;
		if (!(await isExecutable(WINDOWS_HELPER_PATH))) throw new Error(\`Failed to install Windows helper at \$\{WINDOWS_HELPER_PATH}.\`);
	}

	private async process(signal?: AbortSignal): Promise<ChildProcessWithoutNullStreams> {
		await this.ensureInstalled(signal);
		if (signal?.aborted) throw new Error("Operation aborted.");
		if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
		const child = spawn(WINDOWS_HELPER_PATH, [], { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdin.setDefaultEncoding("utf8");
		child.stdout.on("data", (chunk: string) => { if (this.child === child) this.onStdout(chunk); });
		// Drain without retaining or exposing UI text in diagnostics.
		child.stderr.on("data", () => {});
		child.on("exit", () => this.stopChild(child, new Error("Windows helper exited.")));
		child.on("error", () => this.stopChild(child, new Error("Windows helper failed.")));
		this.child = child;
		this.buffer = "";
		return child;
	}

	private onStdout(chunk: string): void {
		this.buffer += chunk;
		if (this.buffer.length > 16 * 1024 * 1024) {
			if (this.child) this.stopChild(this.child, new Error("Windows helper response exceeded the size limit."));
			return;
		}
		for (;;) {
			const newline = this.buffer.indexOf("\\n");
			if (newline < 0) return;
			const line = this.buffer.slice(0, newline).trim();
			this.buffer = this.buffer.slice(newline + 1);
			if (!line) continue;
			let parsed: unknown;
			try { parsed = JSON.parse(line); } catch { continue; }
			if (!parsed || typeof parsed !== "object") continue;
			const id = Reflect.get(parsed, "id");
			if (typeof id !== "string") continue;
			const pending = this.pending.get(id);
			if (!pending) continue;
			this.pending.delete(id);
			pending.cleanup();
			if (Reflect.get(parsed, "protocolVersion") !== WINDOWS_HELPER_PROTOCOL_VERSION) {
				pending.reject(new Error("Windows helper protocol mismatch. Restart Pi to use the installed helper."));
			} else if (Reflect.get(parsed, "ok") === true) {
				pending.resolve(Reflect.get(parsed, "result"));
			} else {
				const details: unknown = Reflect.get(parsed, "error");
				const message = details && typeof details === "object" ? Reflect.get(details, "message") : undefined;
				const code = details && typeof details === "object" ? Reflect.get(details, "code") : undefined;
				const error = new Error(typeof message === "string" ? message : "Windows helper command failed.");
				if (typeof code === "string") Object.assign(error, { code });
				pending.reject(error);
			}
		}
	}

	async command<T>(cmd: string, args: Record<string, unknown> = {}, options?: { timeoutMs?: number; signal?: AbortSignal }): Promise<T> {
		const signal = options?.signal;
		const child = await this.process(signal);
		if (signal?.aborted) throw new Error("Operation aborted.");
		const id = randomUUID();
		const timeoutMs = options?.timeoutMs ?? COMMAND_TIMEOUT_MS;
		return await new Promise<T>((resolve, reject) => {
			const fail = (error: Error) => this.stopChild(child, error);
			const onAbort = () => fail(new Error("Operation aborted."));
			const timer = setTimeout(() => fail(new Error(\`Helper command '\$\{cmd}' timed out after \$\{timeoutMs}ms.\`)), timeoutMs);
			const cleanup = () => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); };
			this.pending.set(id, { resolve: value => resolve(value as T), reject, timer, cleanup });
			signal?.addEventListener("abort", onAbort, { once: true });
			if (signal?.aborted) { onAbort(); return; }
			try {
				child.stdin.write(\`\$\{JSON.stringify({ protocolVersion: WINDOWS_HELPER_PROTOCOL_VERSION, id, cmd, args })}\\n\`, error => { if (error) fail(error); });
			} catch (error) { fail(error instanceof Error ? error : new Error("Windows helper write failed.")); }
		});
	}
}

export const windowsHelper = new WindowsHelperClient();
`;

export type ComputerUsePatchResult = { status: "patched" | "already-patched" | "unsupported-version" | "source-changed" | "missing"; version?: string };
export function transformComputerUseHelper(source: string): { status: "patched" | "already-patched" | "source-changed"; source: string } {
	const digest = hash(source);
	if (digest === PATCHED_SHA256) return { status: "already-patched", source };
	if (digest !== ORIGINAL_SHA256) return { status: "source-changed", source };
	const start = source.indexOf("export class WindowsHelperClient {");
	if (start < 0) return { status: "source-changed", source };
	const prefix = source
		.slice(0, start)
		.replace("timer: NodeJS.Timeout;", "timer: NodeJS.Timeout;\n\tcleanup(): void;")
		.replace('stdio: ["ignore", "pipe", "pipe"], env', 'stdio: ["ignore", "pipe", "pipe"], windowsHide: true, env')
		.replace("stdout += String(chunk);", "stdout = (stdout + String(chunk)).slice(-128 * 1024);")
		.replace("stderr += String(chunk);", "stderr = (stderr + String(chunk)).slice(-128 * 1024);");
	return { status: "patched", source: prefix + replacement };
}
/** Only a known upstream package/helper pair is rewritten; unknown future releases remain intact. */
export async function patchInstalledComputerUse(packageRoot: string): Promise<ComputerUsePatchResult> {
	let metadata: unknown;
	try {
		metadata = JSON.parse(await readFile(join(packageRoot, "package.json"), "utf8"));
	} catch {
		return { status: "missing" };
	}
	if (!metadata || typeof metadata !== "object" || Reflect.get(metadata, "name") !== "@injaneity/pi-computer-use") return { status: "missing" };
	const version: unknown = Reflect.get(metadata, "version");
	if (version !== SUPPORTED_VERSION) return { status: "unsupported-version", version: typeof version === "string" ? version : undefined };
	const target = join(packageRoot, "src/platform/windows/helper.ts");
	let original: string;
	try {
		original = await readFile(target, "utf8");
	} catch {
		return { status: "missing", version };
	}
	const result = transformComputerUseHelper(original);
	if (result.status !== "patched") return { status: result.status, version };
	const backup = join(packageRoot, "src/platform/windows/helper.pi-deveagent-original.ts");
	try {
		await writeFile(backup, original, { flag: "wx" });
	} catch (error) {
		if (!error || typeof error !== "object" || Reflect.get(error, "code") !== "EEXIST") throw error;
	}
	const temporary = target + ".pi-deveagent-" + process.pid + ".tmp";
	await writeFile(temporary, result.source);
	await rename(temporary, target);
	return { status: "patched", version };
}
