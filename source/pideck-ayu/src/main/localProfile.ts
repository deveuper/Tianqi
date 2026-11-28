import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { App } from "electron";

function hasCompleteManagedRuntime(home: string): boolean {
	try {
		resolveManagedPiRuntime(home);
		return true;
	} catch {
		return false;
	}
}

/** Releases kept in the installation's release folders use one existing Agent profile. */
function sharedInstallationHome(home: string, env: NodeJS.ProcessEnv): string {
	if (env.PIAGENT_ISOLATED_PROFILE === "1") return home;
	const releases = dirname(home);
	if (basename(releases).toLowerCase() !== "app-portable") return home;
	const installation = dirname(releases);
	if (existsSync(join(installation, "data", "agent"))) {
		if (!hasCompleteManagedRuntime(installation)) throw new Error(`Pi DeveAgent 主安装运行时不完整或损坏：${installation}。现有模型和认证配置已保留，请修复主安装的 runtime/tools；未切换到便携版本的空配置目录。`);
		return installation;
	}
	return home;
}

/** Local distribution paths are independent from Electron's upstream application name. */
export function getLocalHome(env: NodeJS.ProcessEnv = process.env, executable = process.execPath): string {
	if (env.PIAGENT_HOME) {
		if (!isAbsolute(env.PIAGENT_HOME)) throw new Error("PIAGENT_HOME must be absolute");
		return sharedInstallationHome(resolve(env.PIAGENT_HOME), env);
	}
	const executableDirectory = dirname(executable);
	const managedExecutable = basename(executable).toLowerCase() === "pi deveagent.exe";
	if (managedExecutable) {
		// Recognize only layouts owned by this distribution. A copied EXE inside an
		// unrelated subfolder must not silently adopt some ancestor's profile.
		const candidates = [executableDirectory];
		const leaf = basename(executableDirectory).toLowerCase();
		if (leaf === "shell") candidates.push(dirname(executableDirectory));
		if (leaf === "win-unpacked") {
			const parent = dirname(executableDirectory);
			candidates.push(parent);
			if (basename(parent).toLowerCase() === "app-codex" && basename(dirname(parent)).toLowerCase() === "app-current") candidates.push(dirname(dirname(parent)));
		}
		for (const directory of candidates) if (hasCompleteManagedRuntime(directory)) return sharedInstallationHome(resolve(directory), env);
		throw new Error("Pi DeveAgent runtime is missing. Extract the complete application folder before opening the EXE.");
	}
	for (let directory = dirname(executable); ; directory = dirname(directory)) {
		if (hasCompleteManagedRuntime(directory)) return sharedInstallationHome(resolve(directory), env);
		if (dirname(directory) === directory) break;
	}
	return join(homedir(), ".tianqi-desktop");
}

/** Managed Windows protocol activation uses the normal launcher and its canonical profile. */
export function resolveDesktopProtocolExecutable(env: NodeJS.ProcessEnv = process.env, executable = process.execPath, platform: NodeJS.Platform = process.platform): string {
	if (platform !== "win32" || !isManagedDistribution(env)) return executable;
	const home = getLocalHome(env, executable);
	const launcher = join(home, "Pi DeveAgent.exe");
	return hasCompleteManagedRuntime(home) && existsSync(launcher) ? launcher : executable;
}

/** Keep upstream/WSL test callers compatible while sharing the selected native Pi profile. */
export function getPiAgentDir(env: NodeJS.ProcessEnv = process.env): string {
	return env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
}

export function isManagedDistribution(env: NodeJS.ProcessEnv = process.env): boolean {
	return env.PIAGENT_MANAGED_DISTRIBUTION === "1";
}

export function getLocalReleaseDirectory(home = getLocalHome()): string | undefined {
	const directory = join(home, "releases");
	try {
		return statSync(directory).isDirectory() ? directory : undefined;
	} catch {
		return undefined;
	}
}

/** An explicitly different home is a test/WSL scope, not the native managed profile. */
export function getPiAgentDirForHome(home?: string): string {
	const normalized = home ? resolve(home).toLowerCase() : "";
	if (!normalized || normalized === resolve(homedir()).toLowerCase() || (isManagedDistribution() && normalized === getLocalHome().toLowerCase())) return getPiAgentDir();
	return join(home!, ".pi", "agent");
}

export type ManagedPiRuntime = { prefix: string; packageRoot: string; cli: string; node: string; version: string; slot: string };

/** Reject malformed activation records and paths escaping the local runtime before spawning code. */
export function resolveManagedPiRuntime(home = getLocalHome()): ManagedPiRuntime {
	const root = join(home, "runtime");
	const pointer = join(root, "active.json");
	let slot = "legacy";
	if (existsSync(pointer)) {
		const state: unknown = JSON.parse(readFileSync(pointer, "utf8").replace(/^\uFEFF/, ""));
		if (!state || typeof state !== "object" || !("schemaVersion" in state) || state.schemaVersion !== 1 || !("active" in state) || typeof state.active !== "string") throw new Error("Invalid managed Pi activation record");
		slot = state.active;
	}
	if (slot !== "legacy" && !/^slots\/[0-9]+\.[0-9]+\.[0-9]+-[a-f0-9]{8}$/.test(slot)) throw new Error("Invalid managed Pi slot");
	const prefix = slot === "legacy" ? root : join(root, slot);
	const packageRoot = join(prefix, "node_modules", "@earendil-works", "pi-coding-agent");
	const realRoot = realpathSync(root);
	for (const target of [prefix, packageRoot]) {
		const rel = relative(realRoot, realpathSync(target));
		if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Managed Pi runtime escapes its storage root");
	}
	const metadata: unknown = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
	if (
		!metadata ||
		typeof metadata !== "object" ||
		!("name" in metadata) ||
		metadata.name !== "@earendil-works/pi-coding-agent" ||
		!("version" in metadata) ||
		typeof metadata.version !== "string" ||
		!/^\d+\.\d+\.\d+$/.test(metadata.version) ||
		!("bin" in metadata) ||
		!metadata.bin ||
		typeof metadata.bin !== "object" ||
		!("pi" in metadata.bin) ||
		typeof metadata.bin.pi !== "string"
	)
		throw new Error("Invalid official Pi package metadata");
	const cli = resolve(packageRoot, metadata.bin.pi);
	const cliRelative = relative(realpathSync(packageRoot), realpathSync(cli));
	if (cliRelative.startsWith("..") || isAbsolute(cliRelative)) throw new Error("Pi CLI entry escapes its package");
	const node = join(home, "tools", "node-v22.23.3-win-x64", "node.exe");
	if (!existsSync(node)) throw new Error("Managed Node runtime is missing");
	return { prefix, packageRoot, cli, node, version: metadata.version, slot };
}

/** Apply before settings, session scanners and browser storage are constructed; never modify Pi credentials. */
export function configureLocalProfile(app: Pick<App, "setPath" | "setAppLogsPath">, home = getLocalHome(), env: NodeJS.ProcessEnv = process.env, development = false): void {
	if (!isAbsolute(home)) throw new Error("Local distribution root must be absolute");
	const desktop = join(home, "data", development ? "desktop-codex-dev" : "desktop-codex");
	const temporary = join(home, "data", "tmp");
	const agent = join(home, "data", "agent");
	const paths = { userData: desktop, sessionData: join(desktop, "chromium"), crashDumps: join(desktop, "crashes"), downloads: join(home, "downloads"), temp: temporary } as const;
	for (const [name, directory] of Object.entries(paths)) {
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		app.setPath(name as keyof typeof paths, directory);
	}
	for (const directory of [agent, join(home, "projects"), join(desktop, "logs")]) mkdirSync(directory, { recursive: true, mode: 0o700 });
	app.setAppLogsPath(join(desktop, "logs"));
	Object.assign(env, {
		PIAGENT_HOME: home,
		PIAGENT_MANAGED_DISTRIBUTION: "1",
		PI_CODING_AGENT_DIR: agent,
		PI_COMPUTER_USE_WINDOWS_HELPER_PATH: join(agent, "helpers", "pi-computer-use", "windows-bridge.exe"),
		PIDECK_VISION_CONFIG_DIR: agent,
		PIAGENT_PROJECTS_DIR: join(home, "projects"),
		PI_TELEMETRY: "0",
		RTK_TELEMETRY_DISABLED: "1",
		RTK_DB_PATH: join(home, "data", "rtk", "history.db"),
		RTK_TEE_DIR: join(home, "data", "rtk", "tee"),
		TEMP: temporary,
		TMP: temporary,
		npm_config_cache: join(home, "cache", "npm"),
		PIP_CACHE_DIR: join(home, "cache", "pip"),
		UV_CACHE_DIR: join(home, "cache", "uv"),
		UV_PYTHON_INSTALL_DIR: join(home, "tools", "python"),
		PATH: [join(home, "tools", "node-v22.23.3-win-x64"), join(home, "tools", "rtk"), env.PATH ?? env.Path ?? ""].join(delimiter),
	});
	const settings = join(desktop, "settings.json");
	if (!existsSync(settings))
		writeFileSync(
			settings,
			`${JSON.stringify({ language: "zh-CN", linkOpenMode: "internal", electronChromiumSandbox: true, telemetryEnabled: false, autoDownloadUpdates: false, defaultAgentBackend: "pi", dshAutoImportSessions: false, dshManualStopped: true, hiddenModules: ["dsh"], petEnabled: false, webServiceEnabled: false, webServiceHost: "127.0.0.1", autoSessionTitle: false, piRpcOffline: true, removedBuiltInExtensions: ["pi-deck-goal-mode.ts", "pi-deck-subagents.ts", "pi-deck-session-title.ts"] }, null, 2)}\n`,
			{ flag: "wx", mode: 0o600 },
		);
}
