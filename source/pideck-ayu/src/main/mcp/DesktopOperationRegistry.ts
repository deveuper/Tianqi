import type { IpcMain, IpcMainInvokeEvent } from "electron";
import { basename, dirname, resolve, isAbsolute, join } from "node:path";
import { realpathSync } from "node:fs";
import { ipcChannels } from "../../shared/ipc";
import { redactSecrets } from "../health/redact";

type Handler = Parameters<IpcMain["handle"]>[1];
const DOMAINS = new Set([
	"projects",
	"project-resources",
	"sessions",
	"files",
	"git",
	"moa",
	"settings",
	"config",
	"skills",
	"extensions",
	"local-models",
	"automation",
	"prompts",
	"quick-messages",
	"catalog",
	"skills-store",
	"prompts-store",
	"prompt-store",
	"yao-prompts",
	"skill-store",
	"skill-hub",
	"imagegen",
	"hyperframes",
	"voice-transcription",
	"vision",
	"usage-stats",
	"pi",
	"health",
	"system",
	"app",
	"scratch-pad",
	"memory",
	"resource-import",
	"directory-sessions",
	"codex-sessions",
	"claude-sessions",
	"opencode-sessions",
	"zcode-sessions",
	"workbuddy-sessions",
	"cursor-sessions",
	"editors",
	"terminal",
	"config-backup",
	"backgrounds",
	"sounds",
	"pet",
	"announcement",
	"quick-task",
	"feishu",
	"wsl",
]);
const BLOCKED = /dsh|auth|secret|credential|trust|permission|ui-response|whitelist|raw|export-config|import-config|exec-install|tokendance|usage-probe|clipboard|restart-web|window|quit|dev-tools|edit-command|feedback|clear-local|install-update|test-provider|fetch-models|translate-description/i;
const UI_ONLY = /^(?:open(?:-|$)|choose(?:-|$)|pick(?:-|$))/;
const NATIVE_PATH_ARGUMENT: Record<string, number> = {
	"skills:export-bundle": 0,
	"skills:import-bundle": 0,
	"memory:import-file": 0,
	"memory:import-bundle": 0,
	"memory:export-file": 1,
	"memory:export-bundle": 0,
	"system:health-export-report": 2,
	"system:health-export-bundle": 2,
	"scratch-pad:export": 1,
	"backgrounds:pick": 0,
	"sounds:import-custom": 0,
	"hyperframes:choose-project": 0,
};
const OWNER_ONLY = new Set(["projects:add", "terminal:input", "terminal:launch", "config-backup:read", "config-backup:restore", "app:restart", "config:export", "config:import"]);
// Exact audited channels: prefix guesses misclassify checkout and execution probes.
// New operations remain write-only until their implementation has been reviewed.
const READ = new Set(
	`local-models:get-state local-models:discover local-models:get-releases
projects:list projects:sections-list projects:section-sessions projects:list-root projects:list-worktree-children project-resources:list
editors:list files:list files:search files:read-content files:paths-exist files:stat files:read-base64
catalog:update-status catalog:update-check quick-messages:get
sessions:list sessions:catalog-list sessions:resolve-launch-defaults sessions:catalog-list-archived sessions:catalog-read-messages sessions:catalog-read-message-page sessions:catalog-read-process-events sessions:list-subagents sessions:list-file-changes sessions:list-session-todo sessions:catalog-read-reference-messages sessions:catalog-read-message-full-text sessions:runtime-list sessions:runtime-state sessions:runtime-commands sessions:runtime-list-models sessions:runtime-thinking-levels sessions:runtime-get-fork-messages
automation:get-snapshot automation:preview-cron directory-sessions:list-sources codex-sessions:list-sources claude-sessions:list-sources opencode-sessions:list-sources zcode-sessions:list-sources workbuddy-sessions:list-sources cursor-sessions:list-sources
settings:get skills:list skills:read-content prompts:list prompts:list-by-project prompt-store:search prompt-store:get yao-prompts:list yao-prompts:detail skill-store:search skill-hub:search extensions:list extensions:builtin-update-status extensions:builtin-update-check prompts-store:update-status prompts-store:update-check skills-store:update-status skills-store:update-check
git:list-repos git:branches git:original-content git:commit-log git:commit-count git:refs git:branch-compare git:commit-detail git:commit-file-diff git:diff-file-between git:status git:workspace-file-diff git:ahead-behind
pi:update-check app:info app:check-update app:get-changelog app:check-update-mirrors
projects:list-models projects:list-models-report projects:get-model-spec config:preview-provider-migration config:get-models config:get-settings config:get-append-system config:get-mcp config:get-dir moa:get-config config:provider-catalog config-backup:list
vision:get-config vision:get-log vision:get-events terminal:list terminal:shells terminal:programs pet:state pet:list pet:get-current sounds:list-custom scratch-pad:list scratch-pad:load usage-stats:detect usage-stats:get imagegen:get-config voice-transcription:get-config voice-transcription:get-local-status announcement:list quick-task:get-state system:process-metrics system:diagnostics-snapshot feishu:status-request feishu:bots-list feishu:bindings-list feishu:session-bot-get wsl:list-distros`.split(
		/\s+/,
	),
);
const PRESENTATION_SETTINGS = new Set([
	"theme",
	"accent",
	"themeSkin",
	"themeColorIntensity",
	"themeSurfaceTint",
	"customThemeOverrides",
	"language",
	"fontSize",
	"fontFamilyBase",
	"fontFamilyMono",
	"fontFamilyBaseCustom",
	"fontFamilyMonoCustom",
	"zoomFactor",
	"contentWidth",
	"sidebarWidth",
	"sessionTabsVisible",
	"pinnedSessionIds",
	"showThinking",
	"hideThinkingBlock",
	"themeScheduleLightStart",
	"themeScheduleDarkStart",
	"sidebarProjectAppearance",
]);

export function desktopOperationAccess(channel: string): "read" | "write" | undefined {
	const [domain, action] = channel.split(":");
	if (!DOMAINS.has(domain) || BLOCKED.test(channel) || (UI_ONLY.test(action) && !(channel in NATIVE_PATH_ARGUMENT))) return undefined;
	if (OWNER_ONLY.has(channel)) return undefined;
	return READ.has(channel) ? "read" : "write";
}

/** Configuration readers return parsed, redacted values, never their raw JSON copy. */
export function redactDesktopResult(value: unknown, configuration = false): unknown {
	if (Array.isArray(value)) return value.map((item) => redactDesktopResult(item, configuration));
	if (typeof value === "string" && configuration) return redactSecrets(value);
	if (!value || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key]) => !/^(?:stack|debugDetails)$/i.test(key) && !(configuration && /^(?:raw|rawJson|snippet)$/i.test(key)))
			.map(([key, item]) => [key, /(?:api.?key|token|password|passwd|secret|credentials?|authorization|cookies?|headers|env|private.?key)$/i.test(key) || (configuration && /^(?:key|args)$/i.test(key)) ? "[redacted]" : redactDesktopResult(item, configuration)]),
	);
}

function validateInput(value: unknown, depth = 0): void {
	if (depth > 24) throw new Error("DESKTOP_MCP_INPUT_TOO_DEEP");
	if (value === null || typeof value === "boolean" || typeof value === "number") return;
	if (typeof value === "string") {
		if (value.includes("\0")) throw new Error("DESKTOP_MCP_INVALID_STRING");
		return;
	}
	if (Array.isArray(value)) {
		if (value.length > 10000) throw new Error("DESKTOP_MCP_ARRAY_TOO_LARGE");
		value.forEach((item) => validateInput(item, depth + 1));
		return;
	}
	if (!value || typeof value !== "object") throw new Error("DESKTOP_MCP_INVALID_ARGUMENT");
	for (const [key, item] of Object.entries(value)) {
		if (/^(?:__proto__|prototype|constructor)$/.test(key) || /(?:permission|security|autoApprove|whitelist|trust)/i.test(key)) throw new Error("DESKTOP_MCP_SECURITY_SETTING_FORBIDDEN");
		if (key === "backend" && item !== "pi" && item !== "imagegen") throw new Error("DESKTOP_MCP_BACKEND_FORBIDDEN");
		validateInput(item, depth + 1);
	}
}

export class DesktopOperationRegistry {
	private readonly handlers = new Map<string, { channel: string; access: "read" | "write"; handler: Handler; parameters: string[] }>();
	private readonly names = new Map<string, string>(Object.entries(ipcChannels).map(([name, channel]) => [channel, name]));

	/** Wrap only public registration. Always restore, including a failed startup. */
	async capture<T>(ipc: Pick<IpcMain, "handle">, register: () => Promise<T>): Promise<T> {
		const original = ipc.handle;
		ipc.handle = (channel, handler) => {
			original.call(ipc, channel, handler);
			const access = desktopOperationAccess(channel);
			const name = this.names.get(channel);
			if (access && name) {
				const signature = handler.toString().match(/^(?:async\s*)?(?:function[^\(]*)?\(([^)]*)\)/)?.[1] ?? "";
				this.handlers.set(name, {
					channel,
					access,
					handler,
					parameters: signature
						.split(",")
						.slice(1)
						.map((part) => part.trim().split("=")[0].trim())
						.filter(Boolean),
				});
			}
		};
		try {
			return await register();
		} finally {
			ipc.handle = original;
		}
	}

	list(domain?: string) {
		return [...this.handlers]
			.filter(([, entry]) => !domain || entry.channel.split(":")[0] === domain)
			.map(([operation, { channel, access, parameters }]) => ({ operation, channel, access, parameters }))
			.sort((a, b) => a.operation.localeCompare(b.operation));
	}

	async invoke(operation: string, args: unknown[], event: IpcMainInvokeEvent, allowWrites: boolean): Promise<unknown> {
		const entry = this.handlers.get(operation);
		if (!entry) throw new Error("DESKTOP_MCP_OPERATION_UNAVAILABLE");
		if (entry.access === "write" && !allowWrites) throw new Error("DESKTOP_MCP_READ_ONLY");
		if (!Array.isArray(args) || args.length > 16 || Buffer.byteLength(JSON.stringify(args)) > 2 * 1024 * 1024) throw new Error("DESKTOP_MCP_INVALID_ARGUMENTS");
		validateInput(args);
		if (entry.channel === "sessions:send-prompt" && args[0] && typeof args[0] === "object") {
			const prompt = args[0] as Record<string, unknown>;
			if ([prompt.message, prompt.agentMessage].some((text) => typeof text === "string" && /^\s*\/(?:permission|approve|trust|settings|security)\b/i.test(text))) throw new Error("DESKTOP_MCP_SECURITY_SETTING_FORBIDDEN");
		}
		if (entry.channel === "settings:update") {
			if (args.length !== 1 || !args[0] || typeof args[0] !== "object" || Array.isArray(args[0]) || Object.keys(args[0]).some((key) => !PRESENTATION_SETTINGS.has(key))) throw new Error("DESKTOP_MCP_SETTING_REQUIRES_LOCAL_UI");
		}
		const nativePathIndex = NATIVE_PATH_ARGUMENT[entry.channel];
		if (nativePathIndex !== undefined && (typeof args[nativePathIndex] !== "string" || !String(args[nativePathIndex]).trim() || !isAbsolute(String(args[nativePathIndex])))) throw new Error("DESKTOP_MCP_EXPLICIT_PATH_REQUIRED");
		if (entry.channel.startsWith("files:") || entry.channel.startsWith("git:") || entry.channel.startsWith("scratch-pad:") || nativePathIndex !== undefined) {
			let projectPath = "";
			if (entry.channel.startsWith("git:") && entry.channel !== "git:original-content") {
				let projects: unknown;
				try {
					projects = await this.handlers.get("projectsList")?.handler(event);
				} catch {
					throw new Error("DESKTOP_MCP_PROJECT_PATH_LOOKUP_FAILED");
				}
				if (Array.isArray(projects)) projectPath = projects.find((project) => project.id === args[0])?.path ?? "";
				const repositoryIndex = { "git:commit-file-diff": 4, "git:diff-file-between": 4, "git:workspace-file-diff": 3 }[entry.channel];
				if (repositoryIndex !== undefined && typeof args[repositoryIndex] === "string") projectPath = String(args[repositoryIndex]);
			}
			const inspectPath = (item: unknown): void => {
				if (Array.isArray(item)) return item.forEach(inspectPath);
				if (typeof item !== "string") return;
				if (item.replace(/^[A-Za-z]:[\\/]/, "").includes(":")) throw new Error("DESKTOP_MCP_INVALID_CONTENT_PATH");
				let path = resolve(projectPath && !isAbsolute(item) ? resolve(projectPath, item) : item);
				try {
					path = realpathSync(path);
				} catch {
					try {
						path = join(realpathSync(dirname(path)), basename(path));
					} catch {
						/* Existing IPC validates missing paths. */
					}
				}
				if (path.split(/[\\/]/).some((part) => /^config-backups$/i.test(part)) || /^(?:auth\.json(?:\..*)?|models\.json(?:\..*)?|desktop-mcp-connection\.json(?:\..*)?|credentials?(?:\..*)?|\.env(?:\..*)?|\.npmrc(?:\..*)?|id_(?:rsa|ed25519)(?:\..*)?)$/i.test(basename(path)))
					throw new Error("DESKTOP_MCP_CREDENTIAL_FILE_FORBIDDEN");
			};
			// Only actual content paths, never text, branch names or commit messages.
			if (entry.channel.startsWith("scratch-pad:") && typeof args[0] === "string") {
				inspectPath(args[0]);
				const drafts = await this.handlers.get("scratchPadList")?.handler(event);
				const normalize = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
				if (!Array.isArray(drafts) || !drafts.some((draft) => typeof draft?.path === "string" && normalize(draft.path) === normalize(String(args[0])))) throw new Error("DESKTOP_MCP_DRAFT_PATH_FORBIDDEN");
			}
			if (nativePathIndex !== undefined) inspectPath(args[nativePathIndex]);
			else if (entry.channel.startsWith("files:")) {
				inspectPath(args[0]);
				if (/:(?:copy|move|create|rename)$/.test(entry.channel)) inspectPath(args[1]);
			} else if (entry.channel === "git:original-content") inspectPath(args[0]);
			else if (entry.channel === "git:commit-file-diff") {
				inspectPath(args[2]);
				inspectPath(args[3]);
			} else if (entry.channel === "git:diff-file-between") inspectPath(args[3]);
			else if (entry.channel === "git:workspace-file-diff") {
				inspectPath(args[2]);
				// A renamed credential can have an innocent current name, while the
				// business handler reads its original HEAD name from Git status.
				const status = await this.handlers.get("gitStatus")?.handler(event, args[0], args[3]);
				const normalize = (path: string) => {
					let canonical = resolve(projectPath, path);
					try {
						canonical = realpathSync(canonical);
					} catch {
						/* Deleted resources still have a Git oldPath. */
					}
					return process.platform === "win32" ? canonical.toLowerCase() : canonical;
				};
				if (status && typeof status === "object" && typeof args[2] === "string") {
					for (const group of Object.values(status))
						if (Array.isArray(group))
							for (const resource of group) {
								if (typeof resource?.path === "string" && normalize(resource.path) === normalize(String(args[2]))) inspectPath(resource.oldPath);
							}
				}
			}
		}
		if (entry.channel === "files:read-content" || entry.channel === "files:read-base64") {
			const limit = args[1] ?? 2 * 1024 * 1024;
			if (!Number.isSafeInteger(limit) || Number(limit) <= 0 || Number(limit) > 2 * 1024 * 1024) throw new Error("DESKTOP_MCP_INVALID_FILE_LIMIT");
			args = [args[0], limit, ...args.slice(2)];
		}
		let result: unknown;
		try {
			result = await entry.handler(event, ...args);
		} catch {
			throw new Error("DESKTOP_MCP_BUSINESS_HANDLER_FAILED");
		}
		try {
			return redactDesktopResult(result, entry.channel.startsWith("config:") && entry.channel !== "config:get-append-system");
		} catch {
			throw new Error("DESKTOP_MCP_RESULT_REDACTION_FAILED");
		}
	}
}
