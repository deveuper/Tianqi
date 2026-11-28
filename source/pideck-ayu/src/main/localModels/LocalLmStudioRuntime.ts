import { basename, join } from "node:path";
import { homedir } from "node:os";
import { existsSync, readFileSync, statSync } from "node:fs";
import type { LocalModelProfile, LocalRuntimeStatus } from "../../shared/types/localModels";
import { absolutePath, endpointFor, record } from "./localModelValidation";
import { assertExecutable, type runExecutable } from "./localModelProcesses";

/** Read the official installation pointer only; never install llmster or fall back to a GUI. */
export function assertLmStudioDaemonInstalled(home = homedir()): void {
	const pointer = join(home, ".lmstudio-home-pointer");
	const cache = join(home, ".cache", "lm-studio");
	const root = existsSync(pointer) ? absolutePath(readFileSync(pointer, "utf8").trim(), "LM Studio 目录") : existsSync(cache) ? cache : join(home, ".lmstudio");
	const file = join(root, ".internal", "llmster-install-location.json");
	if (!existsSync(file) || statSync(file).size > 65536) throw new Error("请先通过 LM Studio 官方方式安装 llmster 后台运行时；应用不会安装或启动 GUI 代替它");
	const location: unknown = JSON.parse(readFileSync(file, "utf8"));
	if (!record(location) || typeof location.path !== "string" || basename(location.path).toLowerCase() !== "llmster.exe") throw new Error("LM Studio 的后台运行时安装信息无效");
	assertExecutable(absolutePath(location.path, "llmster 路径"));
}

/** lms can emit wake-up diagnostics before the final --json result. */
export function parseLmsResult(output: string): unknown {
	const line = output
		.trim()
		.split(/\r?\n/)
		.reverse()
		.find((item) => item.trim().startsWith("{"));
	if (!line) throw new Error("LM Studio 未返回 JSON 状态");
	return JSON.parse(line);
}

/** lms controls a singleton daemon. A pre-existing GUI/daemon is always external. */
export class LocalLmStudioRuntime {
	readonly runtimes = new Map<string, { executable: string; status: LocalRuntimeStatus }>();
	private starting = false;
	constructor(
		private readonly run: typeof runExecutable,
		private readonly requireInstalled = assertLmStudioDaemonInstalled,
	) {}
	private async daemon(executable: string, signal?: AbortSignal) {
		const value = parseLmsResult(await this.run(executable, ["daemon", "status", "--json"], signal, 15000));
		if (!record(value) || !["running", "not-running"].includes(String(value.status))) throw new Error("LM Studio 返回了无效的后台状态");
		return value;
	}
	async owns(id: string, signal?: AbortSignal): Promise<boolean> {
		const runtime = this.runtimes.get(id);
		if (!runtime?.status.owned) return false;
		const current = await this.daemon(runtime.executable, signal);
		if (current.status === "running" && current.isDaemon === true && current.pid === runtime.status.pid) return true;
		runtime.status.owned = false;
		runtime.status.state = "stopped";
		runtime.status.pid = undefined;
		return false;
	}
	async start(profile: LocalModelProfile, signal: AbortSignal): Promise<LocalRuntimeStatus> {
		const executable = profile.executablePath ?? "";
		assertExecutable(executable);
		if (basename(executable).toLowerCase() !== "lms.exe") throw new Error("后台模式需要选择 LM Studio 的 lms.exe");
		if (this.starting || [...this.runtimes.values()].some((runtime) => runtime.status.owned)) throw new Error("本应用已有 LM Studio 后台服务正在启动或运行，请先停止或连接它");
		this.starting = true;
		try {
			this.requireInstalled();
			const help = await this.run(executable, ["server", "start", "--help"], signal, 15000);
			if (!help.includes("--bind") || !help.includes("--port")) throw new Error("此 lms 不支持固定本地监听地址和端口");
			if ((await this.daemon(executable, signal)).status !== "not-running") throw new Error("LM Studio 已在运行，请使用外部连接模式；应用不会接管它");
			// Do not abort the short daemon-up command halfway through: remember the returned PID
			// before honoring cancellation, so cancellation can stop only this newly started daemon.
			const started = parseLmsResult(await this.run(executable, ["daemon", "up", "--json"], undefined, 30000));
			if (!record(started) || started.status !== "running" || started.isDaemon !== true || typeof started.pid !== "number" || !Number.isInteger(started.pid) || started.pid <= 0) throw new Error("LM Studio 未确认新后台进程，已保持外部管理");
			const status: LocalRuntimeStatus = { profileId: profile.id, state: "starting", owned: true, pid: started.pid, endpoint: endpointFor(profile), log: "" };
			this.runtimes.set(profile.id, { executable, status });
			try {
				if (signal.aborted) throw new Error("启动已取消");
				if (!(await this.owns(profile.id, signal))) throw new Error("LM Studio 后台进程已变化");
				status.log = await this.run(executable, ["server", "start", "--bind", "127.0.0.1", "--port", String(profile.port)], signal, 30000);
				return status;
			} catch (error) {
				await this.stop(profile.id);
				status.state = "error";
				status.error = error instanceof Error ? error.message : String(error);
				throw error;
			}
		} finally {
			this.starting = false;
		}
	}
	async stop(id: string): Promise<LocalRuntimeStatus | undefined> {
		const runtime = this.runtimes.get(id);
		if (!runtime) return undefined;
		if (await this.owns(id)) {
			await this.run(runtime.executable, ["daemon", "down"], undefined, 30000);
			runtime.status.owned = false;
			runtime.status.state = "stopped";
			runtime.status.pid = undefined;
		}
		return { ...runtime.status };
	}
}
