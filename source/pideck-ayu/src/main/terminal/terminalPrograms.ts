import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { TerminalCliId, TerminalCliProgram, TerminalShell } from "../../shared/types";
import { isManagedDistribution, resolveManagedPiRuntime } from "../localProfile";

const PROGRAMS = [
	{ id: "pi", label: "Pi Agent", command: "pi", args: [] },
	{ id: "codex", label: "Codex", command: "codex", args: [] },
	{ id: "claude", label: "Claude Code", command: "claude", args: [] },
	{ id: "opencode", label: "OpenCode", command: "opencode", args: [] },
	{ id: "mimo", label: "MiMo", command: "mimo", args: [] },
	{ id: "playwright", label: "Playwright CLI", command: "playwright", args: ["--help"] },
	{ id: "agent-browser", label: "agent-browser", command: "agent-browser", args: ["--help"] },
] as const;

/** One explicitly supported installation root, one directory level, no account/config reads. */
export function findCodexDesktopCli(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): string | undefined {
	if (platform !== "win32" || !env.LOCALAPPDATA || !win32.isAbsolute(env.LOCALAPPDATA)) return undefined;
	const root = win32.join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin");
	try {
		const candidates = readdirSync(root, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.slice(0, 128)
			.flatMap((entry) => {
				const path = win32.join(root, entry.name, "codex.exe");
				try {
					const stat = statSync(path);
					return stat.isFile() ? [{ path, mtime: stat.mtimeMs }] : [];
				} catch {
					return [];
				}
			});
		return candidates.sort((a, b) => b.mtime - a.mtime || a.path.localeCompare(b.path))[0]?.path;
	} catch {
		return undefined;
	}
}

/** Native Pi and PTY share this optional discovered directory; system PATH is untouched. */
export function withTerminalProgramPath(env: NodeJS.ProcessEnv, platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
	if (platform !== "win32" || findTerminalExecutable("codex", platform, env)) return env;
	const codex = findCodexDesktopCli(env, platform);
	if (!codex) return env;
	const path = `${env.PATH ?? env.Path ?? ""};${win32.dirname(codex)}`;
	return { ...env, PATH: path, Path: path };
}

/** Bounded, file-only PATH lookup. Never execute a candidate, inspect credentials,
 * scan home directories, or include the current project as an implicit search path. */
export function findTerminalExecutable(command: string, platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string | undefined {
	const path = platform === "win32" ? win32 : posix;
	const isFile = (candidate: string) => {
		try {
			if (!statSync(candidate).isFile()) return false;
			if (platform !== "win32") accessSync(candidate, constants.X_OK);
			return true;
		} catch {
			return false;
		}
	};
	if (path.isAbsolute(command)) return isFile(command) ? command : undefined;
	if (!/^[\w.-]+$/.test(command)) return undefined;
	const extensions = platform === "win32" && !/\.(exe|com|cmd|bat|ps1)$/i.test(command) ? [".exe", ".com", ".cmd", ".bat", ".ps1"] : [""];
	const pathValue = Object.entries(env).find(([key]) => key === "PATH")?.[1] ?? Object.entries(env).find(([key]) => key.toLowerCase() === "path")?.[1] ?? "";
	const directories = [...new Set(pathValue.split(platform === "win32" ? ";" : ":").map((value) => value.trim().replace(/^"(.*)"$/, "$1")))].filter((directory) => path.isAbsolute(directory)).slice(0, 256);
	for (const directory of directories)
		for (const extension of extensions) {
			const candidate = path.join(directory, `${command}${extension}`);
			if (isFile(candidate)) return candidate;
		}
	return undefined;
}

export function discoverTerminalPrograms(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): TerminalCliProgram[] {
	return PROGRAMS.map(({ id, label, command, args }) => {
		if (id === "pi" && platform === "win32" && isManagedDistribution(env)) {
			try {
				if (!env.PIAGENT_HOME || !win32.isAbsolute(env.PIAGENT_HOME)) throw new Error("Missing managed Pi home");
				const runtime = resolveManagedPiRuntime(env.PIAGENT_HOME);
				const quote = (value: string) => `'${value.replace(/'/g, "''")}'`;
				return { id, label, available: true, path: runtime.node, args: [runtime.cli], headlessExample: `& ${quote(runtime.node)} ${quote(runtime.cli)} --mode rpc`, source: "managed-pi", headlessShell: "powershell" };
			} catch {
				// A broken managed installation must not launch another Pi from PATH.
				return { id, label, available: false, args: [], headlessExample: "pi --mode rpc", source: "managed-pi" };
			}
		}
		const executable = findTerminalExecutable(command, platform, env) ?? (id === "codex" ? findCodexDesktopCli(env, platform) : undefined);
		const bundledRoot = env.LOCALAPPDATA ? win32.join(env.LOCALAPPDATA, "OpenAI", "Codex", "bin").toLowerCase() + "\\" : "";
		const bundled = platform === "win32" && id === "codex" && !!executable && !!bundledRoot && win32.normalize(executable).toLowerCase().startsWith(bundledRoot);
		const examples: Record<TerminalCliId, string> = {
			pi: "pi --mode rpc",
			codex: 'codex exec --sandbox read-only --json "Review this project without changing files"',
			claude: 'claude -p "Review this project without changing files" --output-format json',
			opencode: 'opencode run --format json "Review this project without changing files"',
			mimo: 'mimo run --format json "Review this project without changing files"',
			playwright: "playwright screenshot --help",
			"agent-browser": "agent-browser --help",
		};
		const example = bundled ? `& '${executable!.replace(/'/g, "''")}' exec --sandbox read-only --json "Review this project without changing files"` : examples[id];
		return { id, label, available: Boolean(executable), path: executable, args: [...args], headlessExample: example, source: bundled ? "codex-desktop" : "path", ...(bundled ? { headlessShell: "powershell" as const } : {}) };
	});
}

export function requireTerminalProgram(id: TerminalCliId): TerminalCliProgram & { path: string } {
	const program = discoverTerminalPrograms().find((item) => item.id === id);
	if (!program?.available || !program.path) throw new Error(`CLI is not available on PATH: ${id}`);
	return { ...program, path: program.path };
}

/** A fixed discovered executable plus fixed catalog args, never renderer shell text. */
export function terminalProgramShellArgs(shell: TerminalShell, executable: string, args: readonly string[]): string[] {
	const tokens = [executable, ...args];
	if (tokens.some((token) => /[\x00-\x1f\x7f]/.test(token))) throw new Error("Invalid CLI path or argument");
	if (shell === "powershell" || shell === "pwsh") {
		const command = `& ${tokens.map((token) => `'${token.replace(/'/g, "''")}'`).join(" ")}`;
		return ["-NoLogo", "-NoExit", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")];
	}
	if (shell === "cmd") {
		if (tokens.some((token) => /[%!"\^&|<>]/.test(token)) || /\.ps1$/i.test(executable)) throw new Error("Use PowerShell for this CLI path");
		return ["/d", "/k", `"${tokens.map((token) => `"${token}"`).join(" ")}"`];
	}
	// WSL has a separate installation and PATH; never pretend a Windows CLI was discovered there.
	if (shell === "wsl" || shell === "git-bash" || shell === "fish") throw new Error("Open this CLI in PowerShell, cmd, bash, zsh or sh");
	const quote = (token: string) => `'${token.replace(/'/g, "'\\''")}'`;
	return ["-i", "-c", `${tokens.map(quote).join(" ")}; exec ${shell} -i`];
}
