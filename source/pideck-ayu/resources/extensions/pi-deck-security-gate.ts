/**
 * PiDeck Security Gate Extension
 *
 * 安全门执行器：按桌面端写入的策略快照（PIDECK_SECURITY_CONFIG 指向的 JSON）
 * 在 tool_call 事件上执行拦截/确认。
 *
 * 设计约束：
 * - 本文件必须自包含：只能依赖 @earendil-works/pi-coding-agent 与 node 内置模块，
 *   不允许 import PiDeck 源码（扩展在 pi 进程内加载，不共享打包产物）。
 * - 与主进程的契约 = 策略快照 schema（src/shared/types/security.ts 的
 *   SecurityPolicySnapshot）。桌面已注入策略路径时，缺失/损坏/不兼容快照拒绝工具；
 *   只有有效的 enabled=false 配置或未注入路径的独立 CLI 才放行。
 * - 运行时热更新：每次 tool_call 前 stat 快照文件，mtime 变化即重读（带节流），
 *   因此输入框切换会话等级无需重启 agent 即可生效。
 *
 * 动作语义（与主进程 policy.ts 保持一致）：
 * - 工具动作：level.toolActions[tool] ?? level.defaultAction
 * - 危险 bash 命令（命中 denyBashPatterns）：
 *   toolActions.bash === "allow" → 放行；defaultAction === "deny" → 直接拒绝；
 *   其余 → 弹窗询问（先确认再放行）。
 * - 文件访问：denyDirs 黑名单 > 敏感文件保护 > pathPolicy 目录边界，命中即拒绝。
 * - 未配置扩展遵循 defaultAction；可信内置 codemode 仅调度，嵌套调用逐步检查。
 *   电脑工具只向已加载的本地授权桥委托，缺桥和同名不同来源工具不可借此放行。
 */

import type {
	ExtensionAPI,
	ExtensionContext,
	ToolCallEvent,
} from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect } from "node:net";
import { randomUUID } from "node:crypto";

// ── 快照 schema（与 shared/types/security.ts 对齐；扩展侧自包含副本） ──

type SecurityAction = "allow" | "ask" | "deny";
type SecurityPathPolicy = "unrestricted" | "workspace" | "custom";

type SecurityLevelConfig = {
	id: string;
	name: string;
	description: string;
	builtin?: boolean;
	toolActions: Partial<Record<string, SecurityAction>>;
	denyBashPatterns: string[];
	pathPolicy: SecurityPathPolicy;
	customAllowDirs: string[];
	denyDirs: string[];
	protectSensitivePaths: boolean;
	defaultAction: SecurityAction;
};

type SecurityPolicySnapshot = {
	schemaVersion: number;
	enabled: boolean;
	defaultLevelId: string;
	levels: SecurityLevelConfig[];
	sessionLevels: Record<string, string>;
};

// ── 常量 ──

const SCHEMA_VERSION = 1;
/** 有文件/命令专项规则的工具；其它工具仍遵循等级兜底动作。 */
const MANAGED_TOOLS = new Set([
	"read",
	"write",
	"edit",
	"bash",
	"powershell",
	"grep",
	"find",
	"ls",
	"ask_question",
]);
/** 敏感路径模式（与主进程 DEFAULT_SENSITIVE_PATH_PATTERNS 对齐） */
const SENSITIVE_PATH_PATTERNS = [
	"(^|[\\\\/])\\.env([.$]|$)",
	"(^|[\\\\/])\\.git([\\\\/]|$)",
	"(^|[\\\\/])(id_rsa|id_ed25519|id_ecdsa)(\\.pub)?$",
	"(^|[\\\\/])\\.(npmrc|yarnrc|pnpm-workspace)([.$]|$)",
	"(\\.pem|\\.key|\\.p12)$",
];

// ── 快照加载（带 mtime 热更新） ──

let snapshot: SecurityPolicySnapshot | null = null;
let snapshotPath = "";
let sessionId = "";
let lastLoadedAt = 0;
let lastLoadedMtime = 0;
let snapshotRevision = "";
/** 节流窗口：快照文件小，stat 每 2s 最多一次，避免高频工具调用时反复读盘 */
const RELOAD_THROTTLE_MS = 2000;

/**
 * 加载策略快照：
 * - 2s 内且 mtime 未变 → 用缓存（每次 tool_call 只做一次 stat）；
 * - mtime 变化 → 立即重读（会话等级切换 ≤2s 生效）；
 * - 文件缺失 / schema 不匹配 / 解析失败 → 返回 null（调用方按 fail-safe 处理）。
 */
function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isAction(value: unknown): value is SecurityAction {
	return value === "allow" || value === "ask" || value === "deny";
}

function isSnapshot(value: unknown): value is SecurityPolicySnapshot {
	if (!isRecord(value) || value.schemaVersion !== SCHEMA_VERSION || typeof value.enabled !== "boolean" ||
		typeof value.defaultLevelId !== "string" || !Array.isArray(value.levels) || !value.levels.length || !isRecord(value.sessionLevels)) return false;
	const ids = new Set<string>();
	for (const item of value.levels) {
		if (!isRecord(item) || typeof item.id !== "string" || !item.id || ids.has(item.id) || typeof item.name !== "string" ||
			!isRecord(item.toolActions) || !Object.values(item.toolActions).every(isAction) || !isAction(item.defaultAction) ||
			!['unrestricted', 'workspace', 'custom'].includes(String(item.pathPolicy)) || typeof item.protectSensitivePaths !== "boolean") return false;
		for (const key of ['denyBashPatterns', 'customAllowDirs', 'denyDirs']) {
			const list = item[key];
			if (!Array.isArray(list) || !list.every(entry => typeof entry === "string" && entry.trim().length > 0)) return false;
		}
		try { for (const pattern of item.denyBashPatterns as string[]) new RegExp(pattern); } catch { return false; }
		ids.add(item.id);
	}
	// A removed custom level on some other session must not disable every session.
	// The selected session's exact id is checked separately, without fallback.
	return ids.has(value.defaultLevelId) && Object.values(value.sessionLevels).every(id => typeof id === "string");
}

function loadSnapshot(force = false): SecurityPolicySnapshot | null {
	const now = Date.now();
	try {
		if (!snapshotPath || !existsSync(snapshotPath)) {
			snapshot = null;
			return null;
		}
		const mtime = statSync(snapshotPath).mtimeMs;
		if (!force && snapshot && mtime === lastLoadedMtime && now - lastLoadedAt < RELOAD_THROTTLE_MS) {
			return snapshot;
		}
		lastLoadedAt = now;
		lastLoadedMtime = mtime;
		const raw = readFileSync(snapshotPath, "utf8");
		const parsed: unknown = JSON.parse(raw);
		if (!isSnapshot(parsed)) {
			snapshot = null;
			return null;
		}
		snapshotRevision = `${mtime}:${raw}`;
		snapshot = parsed;
		return snapshot;
	} catch {
		snapshot = null;
		return null;
	}
}

// ── 纯规则求值（与主进程 src/main/security/policy.ts 语义一致） ──

function normalizePath(p: string): string {
	return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

function isPathInsideRoot(target: string, root: string): boolean {
	const t = normalizePath(target).toLowerCase();
	const r = normalizePath(root).toLowerCase();
	if (!r || r === "/") return true;
	if (t === r) return true;
	return t.startsWith(r + "/");
}

function matchesSensitivePath(filePath: string): boolean {
	const normalized = normalizePath(filePath);
	return SENSITIVE_PATH_PATTERNS.some((pattern) => {
		try {
			return new RegExp(pattern).test(normalized);
		} catch {
			return false;
		}
	});
}

function resolveLevel(config: SecurityPolicySnapshot, levelId: string): SecurityLevelConfig | null {
	return config.levels.find((level) => level.id === levelId) ?? null;
}

/** 文件访问边界求值：命中黑名单/敏感/越界 → deny；否则 null（交给工具动作决定） */
function evaluatePathAction(
	level: SecurityLevelConfig,
	filePath: string,
	cwd: string,
): SecurityAction | null {
	const canonical = canonicalPath(filePath, cwd);
	if (!canonical) return "deny";
	for (const dir of level.denyDirs) {
		const denied = canonicalPath(dir, cwd);
		if (!denied || isPathInsideRoot(filePath, absolutize(dir, cwd)) || isPathInsideRoot(canonical, denied)) return "deny";
	}
	if (level.protectSensitivePaths && (matchesSensitivePath(filePath) || matchesSensitivePath(canonical))) return "deny";
	if (level.pathPolicy === "unrestricted") return null;
	const workspace = canonicalPath(cwd, cwd);
	if (workspace && isPathInsideRoot(canonical, workspace)) return null;
	if (level.pathPolicy === "custom") {
		for (const dir of level.customAllowDirs) {
			const allowed = canonicalPath(dir, cwd);
			if (allowed && isPathInsideRoot(canonical, allowed)) return null;
		}
	}
	return "deny";
}

/** bash 危险命令求值：命中返回 true（动作组合见 filePolicy 注释 / 下方 bashAction） */
function matchesBashDeny(level: SecurityLevelConfig, command: string): boolean {
	return level.denyBashPatterns.some((pattern) => {
		try {
			return new RegExp(pattern).test(command);
		} catch {
			return false;
		}
	});
}

/** 计算 bash 命令最终动作 */
function bashAction(level: SecurityLevelConfig, command: string, tool = "bash"): SecurityAction {
	const dangerous = matchesBashDeny(level, command);
	// 旧配置没有 PowerShell 字段时继承已配置的 shell 策略，升级不改写存量 JSON。
	const toolAction = level.toolActions[tool] ?? (tool === "powershell" ? level.toolActions.bash : undefined) ?? level.defaultAction;
	if (!dangerous) return toolAction;
	// 危险命令：显式放行 bash → 放行；严格兜底(deny) → 直接拒绝；其余 → 先确认
	if (toolAction === "allow") return "allow";
	if (level.defaultAction === "deny") return "deny";
	return "ask";
}

/** 计算文件工具最终动作：路径边界优先，其次工具动作 */
function fileToolAction(
	level: SecurityLevelConfig,
	tool: string,
	filePath: string | undefined,
	cwd: string,
): SecurityAction {
	if (filePath) {
		const pathAction = evaluatePathAction(level, filePath, cwd);
		if (pathAction) return pathAction;
	}
	return level.toolActions[tool] ?? level.defaultAction;
}

/**
 * 从工具入参中提取文件路径（read/write/edit 有路径字段；grep/find/ls 可选 path）。
 *
 * 注意 pi 各工具的文件字段名不一致：read 与 write/edit 一样用 filePath（见
 * main/feishu 对真实工具事件的解析 toolInputPreview / toolInputSummary），
 * 不是 path。这里做白名单 + 多字段兑底：漏提取 = 目录边界策略被跳过 =
 * 工作目录外的读写被放行（严格等级形同虚设）。
 */
function extractFilePath(tool: string, input: Record<string, unknown>): string | undefined {
	const firstString = (...keys: string[]): string | undefined => {
		for (const key of keys) {
			const value = input[key];
			if (typeof value === "string" && value.length > 0) return value;
		}
		return undefined;
	};
	switch (tool) {
		case "read":
			return firstString("filePath", "path", "file");
		case "write":
		case "edit":
			return firstString("filePath", "path", "file");
		case "grep":
		case "find":
		case "ls":
			// grep/find/ls 的目录字段为 path（可选，缺省搜工作目录）
			return firstString("path", "directory", "filePath");
		default:
			return undefined;
	}
}

/** 绝对路径化：相对路径基于 cwd 解析（与 pi 工具语义一致） */
function absolutize(p: string, cwd: string): string {
	// Match the official tool's normalization before checking its actual target.
	let normalized = p.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");
	if (normalized.startsWith("@")) normalized = normalized.slice(1);
	if (process.platform === "win32" && normalized.startsWith("/") && !normalized.startsWith("//") && !normalized.includes("\\")) {
		const drive = /^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i.exec(normalized);
		if (drive) normalized = `${drive[1].toUpperCase()}:\\${drive[2]?.replace(/\//g, "\\") ?? ""}`;
	}
	if (normalized === "~") normalized = homedir();
	else if (normalized.startsWith("~/") || normalized.startsWith("~\\")) normalized = resolve(homedir(), normalized.slice(2));
	if (normalized.startsWith("file://")) normalized = fileURLToPath(normalized);
	return resolve(cwd, normalized);
}

/** Resolve an existing ancestor too: write may create a file below a junction. */
function canonicalPath(p: string, cwd: string): string | null {
	try {
		let cursor = absolutize(p, cwd);
		const suffix: string[] = [];
		while (!existsSync(cursor)) {
			const parent = dirname(cursor);
			if (parent === cursor) return null;
			suffix.unshift(basename(cursor)); cursor = parent;
		}
		return resolve(realpathSync(cursor), ...suffix);
	} catch { return null; }
}

// ── UI 确认 ──

const UI_ALLOW = "允许执行";
const UI_DENY = "拒绝";
/**
 * 桌面端识别安全确认请求的标题前缀：渲染层据此渲染专用确认卡（工具名 + 等级 +
 * 详情 + 允许/拒绝），而不是把它当成普通 ask 摘要折叠。前缀后跟 JSON 负载
 * {tool, level, detail}，避免详情里的换行/竖线干扰解析。
 */
const SECURITY_CONFIRM_MARKER = "[PI_DECK_SECURITY_CONFIRM]";

/** A child without UI may ask only its managed, authenticated local parent pipe. */
async function confirmWithParent(ctx: ExtensionContext, event: ToolCallEvent, detail: string, level: string): Promise<boolean> {
	const pipe = process.env.PIAGENT_MOA_APPROVAL_PIPE ?? "";
	const token = process.env.PIAGENT_MOA_APPROVAL_TOKEN ?? "";
	const parent = process.env.PIAGENT_MOA_APPROVAL_PARENT_SESSION ?? "";
	if (process.platform !== "win32" || !/^\\\\\.\\pipe\\piagent-moa-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(pipe) ||
		!/^([0-9a-f]{64})$/i.test(token) || !parent || parent !== process.env.PI_SUBAGENT_PARENT_SESSION || ctx.signal?.aborted) return false;
	let childSessionId: string; let childSessionFile: string | undefined;
	try { childSessionId = ctx.sessionManager.getSessionId(); childSessionFile = ctx.sessionManager.getSessionFile(); }
	catch { return false; }
	if (!childSessionId || !childSessionFile || !isAbsolute(childSessionFile) || !event.toolCallId) return false;
	const nonce = randomUUID();
	const request = JSON.stringify({ version: 1, token, nonce, parentSessionId: parent, childSessionId, childSessionFile,
		toolCallId: event.toolCallId, parentToolCallId: event.parentToolCallId, tool: event.toolName, input: event.input, detail, level });
	if (Buffer.byteLength(request, "utf8") > 32768) return false;
	return new Promise(resolveApproval => {
		let settled = false; let pending = "";
		const socket = connect(pipe);
		const timer = setTimeout(() => finish(false), 60_000);
		const abort = () => finish(false);
		function finish(allowed: boolean) {
			if (settled) return;
			settled = true; clearTimeout(timer); ctx.signal?.removeEventListener("abort", abort); socket.destroy();
			resolveApproval(allowed && !ctx.signal?.aborted);
		}
		ctx.signal?.addEventListener("abort", abort, { once: true });
		if (ctx.signal?.aborted) { finish(false); return; }
		socket.setEncoding("utf8");
		socket.on("connect", () => { if (!settled) socket.write(request + "\n"); });
		socket.on("data", chunk => {
			pending += chunk;
			if (Buffer.byteLength(pending, "utf8") > 32768) { finish(false); return; }
			if (!pending.includes("\n")) return;
			try {
				const reply: unknown = JSON.parse(pending.slice(0, pending.indexOf("\n")));
				finish(isRecord(reply) && reply.version === 1 && reply.nonce === nonce && reply.toolCallId === event.toolCallId && reply.allowed === true);
			} catch { finish(false); }
		});
		socket.on("error", () => finish(false)); socket.on("close", () => finish(false)); socket.on("end", () => finish(false));
	});
}

/**
 * 弹窗确认。RPC 模式下取消/无 UI 一律拒绝（fail-safe）。
 * 返回 true = 放行。
 * 结构化负载（非拼接多行字符串）：桌面端能把「审批什么」展开成独立详情区，
 * 而不是被两行摘要吞掉；旧版/非桌面客户端仍能用 options 兜底。
 */
async function confirmAction(
	ctx: ExtensionContext,
	tool: string,
	detail: string,
	levelName: string,
	event: ToolCallEvent,
): Promise<boolean> {
	if (ctx.signal?.aborted || detail.length > 32768) return false;
	try {
		if (!ctx.hasUI) return await confirmWithParent(ctx, event, detail, levelName);
		const payload = JSON.stringify({
			tool,
			level: levelName,
			detail,
		});
		const choice = await ctx.ui.select(`${SECURITY_CONFIRM_MARKER}${payload}`, [
			UI_ALLOW,
			UI_DENY,
		], { signal: ctx.signal, timeout: 60_000 });
		return choice === UI_ALLOW;
	} catch {
		// UI 通道异常（如桌面端已关闭弹窗）→ 拒绝，宁可错杀不可放过
		return false;
	}
}

// ── 系统提示注入：让 agent 提前知道边界，减少无效尝试 ──

function buildSecurityHint(level: SecurityLevelConfig): string | undefined {
	if (level.id === "off") return undefined;
	const lines: string[] = [
		"当前会话启用了桌面端安全管理（等级: " + level.name + "）。",
	];
	if (level.pathPolicy === "workspace" || level.pathPolicy === "custom") {
		lines.push("文件读写仅限工作目录" + (level.pathPolicy === "custom" ? "及显式允许的目录" : "") + "，工作目录之外的文件访问会被拒绝。");
	}
	if (level.denyBashPatterns.length > 0) {
		lines.push("部分危险命令（如 rm -rf、chmod 777、sudo、git push 等）会被拦截或要求用户确认。");
	}
	if (level.protectSensitivePaths) {
		lines.push(".env / .git / 密钥文件等敏感路径受保护，读写会被拒绝。");
	}
	return lines.join("\n");
}

// ── 入口 ──

export default async function securityGateExtension(pi: ExtensionAPI) {
	snapshotPath = process.env.PIDECK_SECURITY_CONFIG ?? "";
	sessionId = process.env.PIDECK_SESSION_ID ?? "";

	if (!snapshotPath) {
		// 桌面端未注入配置路径（旧版本 PiDeck / 独立 CLI 运行）：完全放行
		return;
	}
	let authorizationGeneration = 0;
	for (const name of ["session_start", "session_shutdown", "agent_end"] as const) {
		pi.on(name, () => { authorizationGeneration += 1; });
	}
	const nativeIdentity = (ctx: ExtensionContext): string => {
		try { return JSON.stringify([ctx.sessionManager.getSessionId(), ctx.sessionManager.getSessionFile()]); }
		catch { return ""; }
	};
	const policyFailure = () => ({ block: true as const, reason: "[安全管理] 当前权限配置无法读取或校验；本次工具未执行，请检查权限设置后重试。" });

	pi.on("before_agent_start", (event, ctx) => {
		const config = loadSnapshot();
		if (!config?.enabled) return undefined;
		const levelId = config.sessionLevels[sessionId] ?? config.defaultLevelId;
		const level = resolveLevel(config, levelId);
		if (!level) return undefined;
		const hint = buildSecurityHint(level);
		if (!hint) return undefined;
		return { systemPrompt: (event.systemPrompt ?? ctx.getSystemPrompt?.() ?? "") + "\n\n" + hint };
	});

	pi.on("tool_call", async (event: ToolCallEvent, ctx: ExtensionContext) => {
		try {
		// 热更新：快照 mtime 变化即重读（≤2s），会话等级切换无需重启
		const config = loadSnapshot();
		if (!config) return policyFailure();
		if (ctx.signal?.aborted) return { block: true, reason: "[安全管理] 此工具请求已取消。" };
		if (!config.enabled) return undefined;

		const tool = event.toolName;
		const levelId = config.sessionLevels[sessionId] ?? config.defaultLevelId;
		const level = resolveLevel(config, levelId);
		if (!level) return policyFailure();
		if (level.id === "off") return undefined;
		const generation = authorizationGeneration;
		const revision = snapshotRevision;
		const identity = nativeIdentity(ctx);
		const stillCurrent = () => {
			const latest = loadSnapshot(true);
			if (latest === null || snapshotRevision !== revision || generation !== authorizationGeneration || ctx.signal?.aborted || nativeIdentity(ctx) !== identity) return false;
			const path = extractFilePath(tool, isRecord(event.input) ? event.input : {});
			return !path || evaluatePathAction(level, absolutize(path, ctx.cwd), ctx.cwd) !== "deny";
		};

		const input = isRecord(event.input) ? event.input : {};
		let action: SecurityAction;
		if (!MANAGED_TOOLS.has(tool)) {
			const info = pi.getAllTools?.().find(item => item.name === tool);
			if ((tool === "codemode" || tool === "tool_search") && info?.sourceInfo?.source === "builtin" && info.sourceInfo.path === `builtin:${tool}`) return undefined;
			// Only the installed computer package plus a loaded consent bridge may delegate.
			const sourcePath = info?.sourceInfo?.path?.replace(/\\/g, "/") ?? "";
			if (/\/node_modules\/@injaneity\/pi-computer-use\/extensions\/computer-use\.ts$/i.test(sourcePath)) {
				let approval: (() => Promise<boolean>) | undefined;
				pi.events.emit("pi-deveagent:computer-consent-delegate", Object.freeze({
					toolName: tool, toolCallId: event.toolCallId, sourcePath,
					input, signal: ctx.signal,
					claim: (verifiedSource: string, check: () => Promise<boolean>) => {
						if (approval || verifiedSource.replace(/\\/g, "/") !== sourcePath || typeof check !== "function") return false;
						approval = check; return true;
					},
				}));
				if (approval) {
					try { if (await approval() && stillCurrent()) return undefined; } catch { /* fail closed */ }
					return { block: true, reason: "[安全管理] 电脑授权未获允许、已取消或权限已变更；本次工具未执行。" };
				}
			}
			action = level.toolActions[tool] ?? level.defaultAction;
		} else if (tool === "bash" || tool === "powershell") {
			const command = typeof input.command === "string" ? input.command : "";
			action = bashAction(level, command, tool);
		} else {
			const filePath = extractFilePath(tool, input);
			action = fileToolAction(
				level,
				tool,
				filePath ? absolutize(filePath, ctx.cwd) : undefined,
				ctx.cwd,
			);
		}

		if (action === "allow") return undefined;

		if (action === "deny") {
			const target = tool === "bash" || tool === "powershell"
				? (typeof input.command === "string" ? input.command.slice(0, 200) : "")
				: (typeof input.filePath === "string" || typeof input.path === "string"
					? String(input.filePath ?? input.path)
					: "");
			return {
				block: true,
				reason: `[安全管理·${level.name}] ${tool} 调用被拒绝${target ? `: ${target}` : ""}`,
			};
		}

		// action === "ask"：弹窗确认
		const target = tool === "bash" || tool === "powershell"
			? (typeof input.command === "string" ? input.command : "")
			: (typeof input.filePath === "string" || typeof input.path === "string"
				? String(input.filePath ?? input.path)
				: JSON.stringify(input));
		const allowed = await confirmAction(ctx, tool, target, level.name, event);
		if (allowed && stillCurrent()) return undefined;
		return {
			block: true,
			reason: `[安全管理·${level.name}] ${tool} 调用已拒绝、取消或权限已变更${target ? `: ${target}` : ""}`,
		};
		} catch { return policyFailure(); }
	});
}
