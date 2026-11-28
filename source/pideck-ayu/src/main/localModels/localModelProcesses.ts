import { spawn, execFile, type ChildProcess } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { delimiter, join, dirname } from "node:path";
import { homedir } from "node:os";
import { createServer } from "node:net";
import type { LocalRuntimeInstallation } from "../../shared/types/localModels";

export function assertExecutable(path: string): void {
	if (!existsSync(path) || !statSync(path).isFile() || !/\.exe$/i.test(path)) throw new Error("请选择已安装的本地 EXE 可执行文件");
}
export function assertModelFile(path: string): void {
	if (!existsSync(path) || !statSync(path).isFile() || !/\.gguf$/i.test(path)) throw new Error(`GGUF 文件不存在：${path}`);
}
export function assertRouterSource(directory?: string, preset?: string): void {
	if (!directory && !preset) throw new Error("路由模式需要模型目录或 INI 预设文件");
	if (directory && (!existsSync(directory) || !statSync(directory).isDirectory())) throw new Error("模型目录不存在");
	if (preset && (!existsSync(preset) || !statSync(preset).isFile() || !/\.ini$/i.test(preset))) throw new Error("INI 预设文件不存在");
}
export function localRuntimeEnvironment(): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [name, value] of Object.entries(process.env)) if (/^(SystemRoot|WINDIR|ComSpec|PATHEXT|PATH|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|TEMP|TMP|USERPROFILE|HOME|LOCALAPPDATA|APPDATA|PROGRAMFILES|PROGRAMFILES\(X86\)|CUDA_PATH(?:_V[0-9_]+)?)$/i.test(name)) env[name] = value;
	return env;
}
export function runExecutable(executable: string, args: string[], signal?: AbortSignal, timeout = 15000): Promise<string> {
	assertExecutable(executable);
	return new Promise((resolve, reject) => {
		const child = spawn(executable, args, { windowsHide: true, shell: false, stdio: ["ignore", "pipe", "pipe"], signal, env: localRuntimeEnvironment() });
		let output = "";
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("命令执行超时"));
		}, timeout);
		const append = (chunk: Buffer) => {
			output = (output + chunk.toString("utf8")).slice(-1024 * 1024);
		};
		child.stdout?.on("data", append);
		child.stderr?.on("data", append);
		child.once("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.once("close", (code) => {
			clearTimeout(timer);
			code === 0 ? resolve(output) : reject(new Error(output.slice(-3000) || `命令退出 ${code}`));
		});
	});
}
export function stopOwnedChild(child: ChildProcess): Promise<void> {
	if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("已拥有的进程尚未退出；请重试停止")), 8000);
		child.once("close", () => {
			clearTimeout(timer);
			resolve();
		});
		if (process.platform === "win32" && child.pid && child.constructor.name === "ChildProcess") {
			// Target only a currently live direct child and its descendants. No image-name/global kills.
			execFile(join(process.env.SystemRoot ?? "C:\\Windows", "System32", "taskkill.exe"), ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 7000 }, (error) => {
				if (error && child.exitCode === null && child.signalCode === null) {
					clearTimeout(timer);
					reject(error);
				}
			});
		} else if (!child.kill()) {
			clearTimeout(timer);
			reject(new Error("停止进程失败"));
		}
	});
}
export function assertPortFree(port: number): Promise<void> {
	return new Promise((resolve, reject) => {
		const server = createServer();
		server.once("error", () => reject(new Error(`本地端口 ${port} 已占用；连接外部服务或更换端口`)));
		server.listen(port, "127.0.0.1", () => server.close((error) => (error ? reject(error) : resolve())));
	});
}
/** Bounded discovery: PATH plus a few standard installation paths, never disk scans. */
export function discoverExecutables(managedPath?: string, manualPath?: string, commonAiRoots = process.platform === "win32" ? Array.from("CDEFGHIJKLMNOPQRSTUVWXYZ", (drive) => `${drive}:\\AI`) : []): LocalRuntimeInstallation[] {
	const result: LocalRuntimeInstallation[] = [];
	const add = (engine: LocalRuntimeInstallation["engine"], executablePath: string, source: LocalRuntimeInstallation["source"]) => {
		if (result.some((item) => item.executablePath.toLowerCase() === executablePath.toLowerCase())) return;
		if (existsSync(executablePath) && statSync(executablePath).isFile()) result.push({ engine, executablePath, source });
	};
	for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean).slice(0, 150)) {
		add("llamacpp", join(dir.replace(/^"|"$/g, ""), "llama-server.exe"), "path");
		add("ollama", join(dir.replace(/^"|"$/g, ""), "ollama.exe"), "path");
		add("lmstudio", join(dir.replace(/^"|"$/g, ""), "lms.exe"), "path");
	}
	const local = process.env.LOCALAPPDATA;
	if (local) {
		add("ollama", join(local, "Programs", "Ollama", "ollama.exe"), "common");
		add("lmstudio", join(local, "Programs", "LM Studio", "LM Studio.exe"), "common");
	}
	add("lmstudio", join(homedir(), ".lmstudio", "bin", "lms.exe"), "common");
	// Exact common installation filenames only; never enumerate drives or model folders.
	for (const root of commonAiRoots.slice(0, 26)) {
		add("llamacpp", join(root, "LlamaCPP", "llama-server.exe"), "common");
		add("llamacpp", join(root, "llama.cpp", "llama-server.exe"), "common");
		add("ollama", join(root, "Ollama", "ollama.exe"), "common");
		add("lmstudio", join(root, "LM Studio", "LM Studio.exe"), "common");
		add("lmstudio", join(root, "LM Studio", "lms.exe"), "common");
	}
	if (managedPath) add("llamacpp", managedPath, "managed");
	if (manualPath) {
		assertExecutable(manualPath);
		const name = manualPath.toLowerCase();
		add(name.endsWith("ollama.exe") ? "ollama" : name.endsWith("lms.exe") || name.endsWith("lm studio.exe") ? "lmstudio" : "llamacpp", manualPath, "manual");
	}
	return result;
}
