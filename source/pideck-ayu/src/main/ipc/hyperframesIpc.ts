import { dialog, ipcMain, shell, type BrowserWindow } from "electron";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { access, lstat, mkdir, realpath, stat } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { ipcChannels } from "../../shared/ipc";
import type { HyperFramesProjectResult, HyperFramesRenderResult, HyperFramesStopResult } from "../../shared/types/hyperframes";
import { getLocalHome, getPiAgentDir, resolveManagedPiRuntime } from "../localProfile";

const execFileAsync = promisify(execFile);
const PROJECT_NAME = /^[\p{L}\p{N}][\p{L}\p{N}._-]{0,49}$/u;
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function isSafeHyperFramesProjectName(value: unknown): value is string {
	return typeof value === "string" && PROJECT_NAME.test(value) && !value.endsWith(".") && !WINDOWS_DEVICE_NAME.test(value);
}

export function isOnPiAgentDrive(path: string, home = getLocalHome()): boolean {
	return isAbsolute(path) && parse(resolve(path)).root.toLowerCase() === parse(resolve(home)).root.toLowerCase();
}

export function isPathInsideDirectory(path: string, directory: string): boolean {
	const child = relative(resolve(directory), resolve(path));
	return child !== "" && child !== ".." && !child.startsWith(`..${sep}`) && !isAbsolute(child);
}

export function parseHyperFramesBrowserPath(stdout: string): string {
	const candidate = stdout
		.trim()
		.split(/\r?\n/)
		.map((line) => line.trim())
		.reverse()
		.find((line) => /\.exe$/i.test(line));
	if (!candidate || !isAbsolute(candidate)) throw new Error("HyperFrames did not return an absolute browser path.");
	return candidate;
}

export function parseHyperFramesCliJson(stdout: string, operation: "start" | "stop"): Record<string, unknown> {
	for (const line of stdout.trim().split(/\r?\n/).reverse()) {
		try {
			const value: unknown = JSON.parse(line);
			if (value && typeof value === "object" && "operation" in value && value.operation === operation && "ok" in value && value.ok === true && "result" in value && value.result && typeof value.result === "object") {
				return value.result as Record<string, unknown>;
			}
		} catch {
			// npm can print notices around the CLI's final JSON line.
		}
	}
	throw new Error(`HyperFrames ${operation} did not return a successful JSON result.`);
}

async function ensureHyperFramesProject(projectPath: string): Promise<string> {
	if (!isAbsolute(projectPath) || projectPath.length > 4096) throw new Error("Invalid project path.");
	const path = await realpath(resolve(projectPath));
	if (!isOnPiAgentDrive(path)) throw new Error("HyperFrames projects must be stored on the PiAgent data drive.");
	const info = await stat(path).catch(() => null);
	if (!info?.isDirectory()) throw new Error("The selected folder does not exist.");
	await Promise.all([access(join(path, "hyperframes.json"), constants.R_OK), access(join(path, "index.html"), constants.R_OK)]).catch(() => {
		throw new Error("This folder is missing HyperFrames project files (hyperframes.json and index.html).");
	});
	return path;
}

export function registerHyperFramesIpc(deps: { getMainWindow: () => BrowserWindow | null; getProcessEnv: () => NodeJS.ProcessEnv }): void {
	const chooseDirectory = async (title: string, defaultPath?: string) => {
		const options = { title, ...(defaultPath ? { defaultPath } : {}), properties: ["openDirectory", "createDirectory"] as Array<"openDirectory" | "createDirectory"> };
		const window = deps.getMainWindow();
		const result = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
		return result.canceled ? null : (result.filePaths[0] ?? null);
	};

	const runCli = async (args: string[], cwd: string, timeout: number, browserPath?: string) => {
		const home = getLocalHome();
		const runtime = resolveManagedPiRuntime(home);
		const npxCli = join(dirname(runtime.node), "node_modules", "npm", "bin", "npx-cli.js");
		await access(npxCli, constants.R_OK);
		const appData = join(home, "data", "desktop-codex", "hyperframes-home");
		const temp = join(home, "data", "tmp");
		const npmCache = join(home, "cache", "npm");
		const appDataRoaming = join(appData, "AppData", "Roaming");
		const appDataLocal = join(appData, "AppData", "Local");
		await Promise.all([mkdir(temp, { recursive: true }), mkdir(npmCache, { recursive: true }), mkdir(appDataRoaming, { recursive: true }), mkdir(appDataLocal, { recursive: true })]);
		const inherited = deps.getProcessEnv();
		const runtimePath = [dirname(runtime.node), inherited.PATH ?? inherited.Path].filter(Boolean).join(delimiter);
		// npm/HyperFrames is third-party code. Pass only OS/runtime paths and proxy routing, never model API credentials.
		const env: NodeJS.ProcessEnv = {
			PATH: runtimePath,
			Path: runtimePath,
			SystemRoot: process.env.SystemRoot,
			WINDIR: process.env.WINDIR,
			COMSPEC: process.env.COMSPEC,
			PATHEXT: process.env.PATHEXT,
			PIAGENT_HOME: home,
			PIAGENT_MANAGED_DISTRIBUTION: "1",
			PI_CODING_AGENT_DIR: getPiAgentDir(),
			TEMP: temp,
			TMP: temp,
			USERPROFILE: appData,
			HOME: appData,
			APPDATA: appDataRoaming,
			LOCALAPPDATA: appDataLocal,
			NPM_CONFIG_CACHE: npmCache,
			npm_config_cache: npmCache,
			HYPERFRAMES_SKIP_SKILLS: "1",
			HYPERFRAMES_NO_UPDATE_CHECK: "1",
			HYPERFRAMES_NO_TELEMETRY: "1",
		};
		for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"]) {
			if (inherited[key]) env[key] = inherited[key];
		}
		if (browserPath) env.HYPERFRAMES_BROWSER_PATH = browserPath;
		const { stdout, stderr } = await execFileAsync(runtime.node, [npxCli, "--yes", "--no-fund", "--no-audit", "hyperframes@latest", ...args], {
			cwd,
			env,
			encoding: "utf8",
			timeout,
			maxBuffer: 10 * 1024 * 1024,
			windowsHide: true,
		});
		return { stdout: String(stdout), stderr: String(stderr) };
	};

	const ensureRenderBrowser = async (projectPath: string) => {
		const home = getLocalHome();
		const browserCache = join(home, "data", "desktop-codex", "hyperframes-home", ".cache", "hyperframes");
		const readBrowserPath = async () => {
			const { stdout } = await runCli(["browser", "path"], projectPath, 60_000);
			const browserPath = await realpath(parseHyperFramesBrowserPath(stdout));
			if (!isPathInsideDirectory(browserPath, browserCache) || !(await stat(browserPath)).isFile()) throw new Error("HyperFrames browser is not installed in PiAgent's F: drive cache.");
			return browserPath;
		};
		try {
			return await readBrowserPath();
		} catch {
			await runCli(["browser", "ensure", "--force"], projectPath, 5 * 60_000);
			return await readBrowserPath();
		}
	};

	const startPreview = async (projectPath: string): Promise<HyperFramesProjectResult> => {
		const path = await ensureHyperFramesProject(projectPath);
		const { stdout } = await runCli(["preview", path, "--background", "--no-open", "--json"], path, 120_000);
		const result = parseHyperFramesCliJson(stdout, "start");
		const port = result.port;
		const host = result.host;
		const projectName = basename(path);
		if (result.ready !== true || typeof port !== "number" || !Number.isInteger(port) || port < 1 || port > 65535 || (host !== "127.0.0.1" && host !== "localhost" && host !== "::1")) {
			throw new Error("HyperFrames Studio returned an invalid local preview address.");
		}
		const displayHost = host === "::1" ? "[::1]" : host;
		return { ok: true, projectPath: path, studioUrl: `http://${displayHost}:${port}/#project/${encodeURIComponent(projectName)}` };
	};

	ipcMain.handle(ipcChannels.hyperFramesChooseParent, () => chooseDirectory("选择视频项目保存位置", join(getLocalHome(), "projects")));
	ipcMain.handle(ipcChannels.hyperFramesChooseProject, async (_event, directory?: unknown) => {
		if (directory !== undefined && typeof directory !== "string") throw new Error("Invalid project path.");
		const path = directory === undefined ? await chooseDirectory("选择 HyperFrames 项目文件夹") : directory;
		if (!path) return null;
		return ensureHyperFramesProject(path);
	});
	ipcMain.handle(ipcChannels.hyperFramesCreateProject, async (_event, parentValue: unknown, nameValue: unknown): Promise<HyperFramesProjectResult> => {
		let projectPath: string | undefined;
		try {
			if (typeof parentValue !== "string" || !isAbsolute(parentValue) || parentValue.length > 4096 || !isSafeHyperFramesProjectName(nameValue)) throw new Error("Enter a project name using letters, numbers, dots, underscores, or hyphens (up to 50 characters).");
			const parent = await realpath(resolve(parentValue));
			if (!isOnPiAgentDrive(parent)) throw new Error("Choose a save location on the PiAgent data drive.");
			const parentInfo = await stat(parent).catch(() => null);
			if (!parentInfo?.isDirectory()) throw new Error("The selected save location does not exist.");
			projectPath = join(parent, nameValue);
			try {
				await lstat(projectPath);
				throw new Error("A folder with this project name already exists.");
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
			await runCli(["init", projectPath, "--example", "blank", "--non-interactive", "--skip-skills"], parent, 180_000);
			await ensureHyperFramesProject(projectPath);
			const preview = await startPreview(projectPath);
			return preview;
		} catch (error) {
			const detail = error instanceof Error ? error.message : String(error);
			return { ok: false, error: detail.slice(-1200), ...(projectPath ? { projectPath } : {}) };
		}
	});
	ipcMain.handle(ipcChannels.hyperFramesStartPreview, async (_event, projectPath: unknown): Promise<HyperFramesProjectResult> => {
		try {
			if (typeof projectPath !== "string") throw new Error("Invalid project path.");
			return await startPreview(projectPath);
		} catch (error) {
			return { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(-1200) };
		}
	});
	ipcMain.handle(ipcChannels.hyperFramesStopPreview, async (_event, projectPath: unknown): Promise<HyperFramesStopResult> => {
		try {
			if (typeof projectPath !== "string") throw new Error("Invalid project path.");
			const path = await ensureHyperFramesProject(projectPath);
			const { stdout } = await runCli(["preview", path, "--stop", "--json"], path, 60_000);
			parseHyperFramesCliJson(stdout, "stop");
			return { ok: true };
		} catch (error) {
			return { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(-1200) };
		}
	});
	ipcMain.handle(ipcChannels.hyperFramesRender, async (_event, projectPath: unknown): Promise<HyperFramesRenderResult> => {
		try {
			if (typeof projectPath !== "string") throw new Error("Invalid project path.");
			const path = await ensureHyperFramesProject(projectPath);
			const browserPath = await ensureRenderBrowser(path);
			const outputPath = join(path, `PiAgent-${Date.now()}-${randomUUID().slice(0, 8)}.mp4`);
			await runCli(["render", path, "--output", outputPath, "--quality", "standard"], path, 30 * 60_000, browserPath);
			const renderedPath = await realpath(outputPath);
			if (!isPathInsideDirectory(renderedPath, path)) throw new Error("The rendered video is outside the selected project folder.");
			const output = await stat(renderedPath);
			if (!output.isFile() || output.size <= 0) throw new Error("HyperFrames finished without producing a non-empty video file.");
			shell.showItemInFolder(renderedPath);
			return { ok: true, outputPath: renderedPath, sizeBytes: output.size };
		} catch (error) {
			return { ok: false, error: (error instanceof Error ? error.message : String(error)).slice(-1200) };
		}
	});
}
