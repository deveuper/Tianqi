import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { MoaRunSnapshot } from "../../src/shared/moaRunState";
import type { MoaPreferences, MoaThinkingLevel } from "../../src/shared/types/moa";
import { withMoaConfigLock } from "./moaPreferencesLock.ts";
import { recoverMoaChildResults, readOwnedMoaStatus, readOwnedMoaSession, ownedMoaChildSessionPath } from "./moaRecovery.mjs";
import { moaStepProgress } from "./moaProgress.mjs";
import { createMoaApprovalBridge } from "./moaApprovalBridge.mjs";
import registerMoaProviderCompat from "./moaProviderCompat.mjs";
import { registerBoss } from "./boss.mjs";
import { getBossProviderAvailability, runBossProvider } from "./bossProviders.mjs";
import { prepareBossMoaTask, readCompletedMoaHandoff } from "./bossMoaHandoff.mjs";
import {
	MOA_LIMITS,
	moaCompletionStatus,
	createMoaDiscussionWorkflow,
	createRoleDefinition,
	listUsableModels,
	parseMoaArgs,
	readMoaCheckpoint,
	restorePausedMoa,
	requestMoaRpc,
	validatePreference,
	updateMoaDefaultPreferences,
} from "./moa.mjs";

const root = path.resolve(process.env.PIAGENT_HOME?.trim() || path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."));
// The desktop/CLI launcher pins this to the selected official runtime slot.
const sdk = process.env.PIAGENT_ACTIVE_ENGINE_ROOT ?? path.join(root, "runtime/node_modules/@earendil-works/pi-coding-agent");
const node = path.join(root, "tools/node-v22.23.3-win-x64/node.exe");
const metadata = JSON.parse(fs.readFileSync(path.join(sdk, "package.json"), "utf8"));
if (metadata.name !== "@earendil-works/pi-coding-agent" || !/^\d+\.\d+\.\d+$/.test(metadata.version) || !fs.existsSync(node)) {
  throw new Error("PiAgent subagents require a verified official Pi release and the F-drive Node runtime.");
}
// These variables affect this Pi host and its children, never the system environment.
process.env.PI_SUBAGENTS_PI_CODING_AGENT_PACKAGE_ROOT = sdk;
process.env.PI_PACKAGE_DIR = sdk;
process.env.PI_SUBAGENT_PI_BINARY = path.join(sdk, metadata.bin.pi);
process.env.PIAGENT_SUBAGENT_NODE_BINARY = node;
process.env.PI_SUBAGENTS_TEMP_ROOT ??= path.join(root, "data/subagents/runtime");
process.env.PATH = [path.dirname(node), process.env.PATH ?? process.env.Path ?? ""].join(path.delimiter);

export default async function register(pi: ExtensionAPI) {
	registerMoaProviderCompat(pi);
	// pi-subagents <=0.74 requires an unused alias removed by official Pi 1.0.
	// Match upstream's optional-alias fix without editing either installed package.
	const aliasesPath = path.join(root, "packages/node_modules/pi-subagents/src/runs/background/runner-aliases.js");
	if (fs.existsSync(aliasesPath)) {
		const aliases = await import(pathToFileURL(aliasesPath).href);
		const peerRoot = aliases.findHostPeerPackageDir?.(sdk, "@earendil-works/pi-agent-core");
		const peerExports = peerRoot ? JSON.parse(fs.readFileSync(path.join(peerRoot, "package.json"), "utf8")).exports : undefined;
		if (peerExports && typeof peerExports === "object" && !Object.keys(peerExports).some((key) => key === "./node" || key.includes("*")) && Array.isArray(aliases.HOST_PEER_ALIASES)) {
			const index = aliases.HOST_PEER_ALIASES.findIndex((alias: { specifier: string }) => alias.specifier === "@earendil-works/pi-agent-core/node");
			if (index >= 0) aliases.HOST_PEER_ALIASES.splice(index, 1);
		}
	}
	const upstream = await import(pathToFileURL(path.join(root, "packages/node_modules/pi-subagents/index.js")).href);
  upstream.default(pi);
	const boss = registerBoss(pi, {
		stateDir: path.join(agentConfigDir, "boss", "v1"),
		withLock: withMoaConfigLock,
		runProvider: runBossProvider,
		getAvailability: getBossProviderAvailability,
		readMoaHandoff: readCompletedMoaHandoff,
	});
	registerMoaCommand(pi, boss.readHandoff);
}

type ModelOption = { key: string; label: string };
type RoleRegistrations = { dispose(): void }[];
type MoaDashboard = {
	ctx: ExtensionContext;
	task: string;
	implement: boolean;
	assignments: [string, string][];
	proposalCount: number;
	reviewer: string;
	final: string;
	roleLabels: Map<string, string>;
	status: string;
	events: string[];
	results: string[];
	reusedResults?: string[];
	runId?: string;
	snapshot: MoaRunSnapshot;
	persist?: (snapshot: MoaRunSnapshot) => void;
	recordChild?: (record: Record<string, unknown>) => void;
	stageOutputs?: Map<number, string>;
	recordedChildren?: Set<string>;
};
type ActiveMoa = MoaDashboard & { registrations: RoleRegistrations; launchUnconfirmed?: boolean; completing?: boolean; pauseRequested?: boolean; checkpoint?: unknown; makeWorkflow?: (checkpoint?: unknown) => ReturnType<typeof createMoaDiscussionWorkflow>; approvalBridge?: { close(): void }; progressTimer?: ReturnType<typeof setInterval>; progressReading?: boolean; progressSeen?: Map<number, string> };

const agentConfigDir = process.env.PI_CODING_AGENT_DIR?.trim() || path.join(root, "data/agent");
const moaConfigPath = path.join(agentConfigDir, "extensions/piagent-subagents/moa-preferences.json");
const moaWidgetKey = "piagent-moa-workflow";
const moaStateWidgetKey = "piagent-moa-state";
const moaEntryType = "piagent-moa-state-v1";
const runtimeInstance = randomUUID();
let activeMoa: ActiveMoa | undefined;
let lastMoa: MoaDashboard | undefined;
const recentMoaCompletions = new Map<string, Record<string, unknown>>();
type MoaChildEvent = { label: string; status: string; agent?: string; phase?: string; reason?: string; stepIndex?: number };
const pendingMoaChildEvents = new Map<string, MoaChildEvent[]>();

function readMoaPreferences(projectPath: string): unknown {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(moaConfigPath, "utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
		if (parsed.schemaVersion === 2) {
			const normalized = projectPath.trim().replaceAll("\\", "/").replace(/\/$/, "");
			const projectKey = /^[a-z]:(?:\/|$)/i.test(normalized) || normalized.startsWith("//") ? normalized.toLowerCase() : normalized;
			return Object.hasOwn(parsed.projectOverrides ?? {}, projectKey) ? parsed.projectOverrides[projectKey] : parsed.templates?.find((template: { id: string }) => template.id === parsed.defaultTemplateId)?.preferences;
		}
		return parsed;
	} catch {
		return undefined;
	}
}

function saveMoaPreferences(preferences: unknown): void {
	withMoaConfigLock(moaConfigPath, () => {
		fs.mkdirSync(path.dirname(moaConfigPath), { recursive: true });
		const tempPath = `${moaConfigPath}.${process.pid}.${randomUUID()}.tmp`;
		let current: unknown;
		try {
			current = JSON.parse(fs.readFileSync(moaConfigPath, "utf8"));
		} catch (error) {
			if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error;
		}
		const value: unknown = updateMoaDefaultPreferences(current, preferences);
		try {
			fs.writeFileSync(tempPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
			fs.renameSync(tempPath, moaConfigPath);
		} finally {
			if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
		}
	});
}

function roleDefinition(role: string, model: string, implementation: boolean, prompt?: string, thinking?: MoaThinkingLevel) {
	return createRoleDefinition(role, model, implementation, prompt, thinking);
}

function registerMoaRoles(pi: ExtensionAPI, roles: Pick<MoaPreferences, "proposals" | "reviewer" | "final" | "executor">, implementation: boolean) {
	if (implementation && !roles.executor?.model) throw new Error("实施模式需要先选择独立实施角色和模型。");
	const id = randomUUID().replaceAll("-", "").slice(0, 12);
	const registrations: RoleRegistrations = [];
	const agents = {
		proposals: roles.proposals.map((role, index) => ({ agent: `moa-p${index + 1}-${id}`, label: role.name, model: role.model })),
		reviewer: { agent: `moa-review-${id}`, label: roles.reviewer.name, model: roles.reviewer.model },
		synthesis: { agent: `moa-synth-${id}`, label: `${roles.reviewer.name} · 方案互审`, model: roles.reviewer.model },
		final: { agent: `moa-final-${id}`, label: roles.final.name, model: roles.final.model },
		...(implementation ? { executor: { agent: `moa-exec-${id}`, label: roles.executor!.name, model: roles.executor!.model } } : {}),
	};
	const definitions = [
		...roles.proposals.map((role, index) => ({ name: agents.proposals[index].agent, role: "proposal", model: role.model, prompt: role.prompt, thinking: role.thinking })),
		{ name: agents.reviewer.agent, role: "reviewer", model: roles.reviewer.model, prompt: roles.reviewer.prompt, thinking: roles.reviewer.thinking },
		{ name: agents.synthesis.agent, role: "synthesis", model: roles.reviewer.model, prompt: roles.reviewer.prompt, thinking: roles.reviewer.thinking },
		{ name: agents.final.agent, role: "final", model: roles.final.model, prompt: roles.final.prompt, thinking: roles.final.thinking },
		...(agents.executor ? [{ name: agents.executor.agent, role: "executor", model: agents.executor.model, prompt: roles.executor?.prompt, thinking: roles.executor?.thinking }] : []),
	];
	for (const item of definitions) {
		const definition = roleDefinition(item.role, item.model, implementation && item.role === "executor", item.prompt, item.thinking);
		definition.extensions = ["moaProviderCompat.mjs", "moaResultIntegrity.mjs", "moaSearchScope.mjs"].map((file) => path.join(path.dirname(fileURLToPath(import.meta.url)), file));
		if (process.env.PIDECK_SECURITY_CONFIG) {
			const gateArgument = process.argv.find((argument, index) => index > 0 && ["--extension", "-e"].includes(process.argv[index - 1]) && path.basename(argument) === "pi-deck-security-gate.ts");
			const gate = gateArgument ?? path.join(root, "resources/extensions/pi-deck-security-gate.ts");
			if (!path.isAbsolute(gate) || !fs.existsSync(gate)) throw new Error("MoA子Agent无法加载当前安全门；未启动未受管的工具会话。");
			definition.extensions.push(fs.realpathSync(gate));
		}
		const request = {
			version: 1,
			name: item.name,
			definition,
		} as const;
		pi.events.emit("pi-subagents:runtime-agent-register:v1", request);
		const result = (request as typeof request & { result?: { ok: boolean; registration?: { dispose(): void }; error?: Error } }).result;
		if (!result?.ok || !result.registration) {
			for (const registration of registrations) registration.dispose();
			throw result?.error ?? new Error("pi-subagents runtime-agent registration is unavailable.");
		}
		registrations.push(result.registration);
	}
	return { agents, registrations };
}

async function connectMoaApprovalBridge(owner: ActiveMoa): Promise<void> {
	const ctx = owner.ctx;
	if (!process.env.PIDECK_SECURITY_CONFIG || !ctx.hasUI || process.platform !== "win32") return;
	owner.approvalBridge?.close();
	owner.approvalBridge = await createMoaApprovalBridge({ parentSessionId: owner.snapshot.piSessionId, parentSessionFile: owner.snapshot.sessionFile!, tempRoot: process.env.PI_SUBAGENTS_TEMP_ROOT!, agents: new Set(owner.snapshot.roles.map((role) => role.agent)), writableAgents: new Set(owner.snapshot.roles.filter((role) => role.kind === "executor").map((role) => role.agent)), current: () => activeMoa === owner && owner.ctx.sessionManager.getSessionId() === owner.snapshot.piSessionId && ["starting", "resuming", "running", "unconfirmed"].includes(owner.snapshot.status), getRunId: () => owner.runId, select: (title: string, options: string[], settings: { signal: AbortSignal; timeout: number }) => ctx.ui.select(title, options, settings), note: (message: string) => { owner.events.push(message); renderMoaWidget(owner); } });
	owner.events.push("子Agent审批已连接当前父会话");
}

function registerMoaCommand(pi: ExtensionAPI, readBossHandoff: (ctx: ExtensionContext, participant: string) => Promise<{ participant: string; text: string }>): void {
	pi.registerCommand("moa", {
		description: "多模型群聊 → 互审 → 决策；--rounds 2 多轮，--implement 独立实施 Agent，--strict-json 严格最终JSON",
		async handler(rawArgs, ctx) {
			const parsed = parseMoaArgs(rawArgs);
			if (parsed.command === "prepare") { ctx.ui.notify("MoA已准备。请在当前会话输入具体目标，再选择使用MoA发送；不会仅凭“开始”启动模型任务。", "info"); return; }
			if (parsed.command === "resume") {
				const run = activeMoa;
				if (!run || run.snapshot.status !== "paused" || !run.makeWorkflow || run.ctx.sessionManager.getSessionId() !== ctx.sessionManager.getSessionId()) { ctx.ui.notify("当前会话没有可恢复的MoA暂停任务。", "warning"); return; }
				const previousRunId = run.runId;
				try {
					const workflow = run.makeWorkflow(readMoaCheckpoint(run.checkpoint));
					run.snapshot.status = "resuming"; run.status = "正在恢复"; run.launchUnconfirmed = true; run.completing = false; run.pauseRequested = false; run.runId = undefined;
					run.stageOutputs = new Map();
					renderMoaWidget(run);
					await connectMoaApprovalBridge(run);
					const response = await requestMoaRpc(pi.events, "spawn", { ...workflow, async: true, context: "fresh" }, 60000, randomUUID());
					if (activeMoa !== run || run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
					if (response.timedOut) { run.snapshot.status = "unconfirmed"; run.status = "恢复回执未确认；未重复请求"; renderMoaWidget(run); return; }
					if (!response.success) throw new Error(response.error?.message ?? "MoA恢复失败");
					const id = readRunId(response.data); if (!id) throw new Error("MoA恢复没有返回运行标识");
					run.runId = id; run.snapshot.runId = id; run.snapshot.status = "running"; run.launchUnconfirmed = false; run.status = "正在运行";
					run.results = [...(run.reusedResults ?? [])];
					run.events.push("已从暂停阶段恢复；完成阶段复用原结果，未完成阶段重新请求"); renderMoaWidget(run); flushMoaChildEvents(id); startMoaProgress(run);
					const earlyCompletion = recentMoaCompletions.get(id); if (earlyCompletion) { recentMoaCompletions.delete(id); void completeMoaRun(pi, run, earlyCompletion); }
				} catch (error) { if (activeMoa === run) { run.approvalBridge?.close(); run.snapshot.status = "paused"; run.status = "恢复失败；暂停证据保留"; run.runId = previousRunId; run.launchUnconfirmed = false; renderMoaWidget(run); } ctx.ui.notify(error instanceof Error ? error.message : String(error), "error"); }
				return;
			}
			if (parsed.configError) { ctx.ui.notify(parsed.configError, "warning"); return; }
			if (parsed.command === "run" && parsed.rounds !== undefined && (!Number.isSafeInteger(parsed.rounds) || (parsed.rounds !== -1 && parsed.rounds < 1))) {
				ctx.ui.notify("讨论轮数必须为正整数或 -1（不限轮次）；每轮都会产生模型用量。", "warning");
				return;
			}
			const usableModels: ModelOption[] = listUsableModels(ctx.modelRegistry);
			if (parsed.command === "models") {
				ctx.ui.notify(usableModels.length
					? `当前已认证可用模型：\n${usableModels.map((model) => model.label).join("\n")}`
					: "Pi当前没有已认证且可用的模型。请先在模型设置中配置提供商；MoA不会使用未认证的目录模型。", usableModels.length ? "info" : "warning");
				return;
			}
			if (parsed.command === "status" || parsed.command === "stop" || parsed.command === "pause") {
				if (!activeMoa) {
					if (parsed.command === "status" && lastMoa) {
						renderMoaWidget(lastMoa);
						ctx.ui.notify([
							`最近 MoA：${lastMoa.status}`,
							`任务：${lastMoa.task}`,
							"角色 / 模型：",
							...lastMoa.assignments.map(([role, model]) => `${role} → ${model}`),
							...lastMoa.events.slice(-10),
							...lastMoa.results,
						].join("\n"), "info");
						return;
					}
					ctx.ui.notify("当前会话没有由MoA启动且仍在跟踪的工作流；不会查询或停止其他子代理。", "info");
					return;
				}
				if (activeMoa.launchUnconfirmed || !activeMoa.runId) {
					ctx.ui.notify("MoA启动回执未确认；不会重试或向其他子代理发送停止请求。请先检查pi-subagents状态，退出本会话时会清理临时角色注册。", "warning");
					return;
				}
				const run = activeMoa;
				if (parsed.command === "pause" && ["paused", "pausing"].includes(run.snapshot.status)) return;
				if (parsed.command === "stop" && run.snapshot.status === "paused") { run.approvalBridge?.close(); for (const registration of run.registrations) registration.dispose(); run.snapshot.status = "stopped"; run.status = "已停止"; run.checkpoint = undefined; activeMoa = undefined; lastMoa = run; renderMoaWidget(run); return; }
				if (parsed.command === "pause") { run.pauseRequested = true; run.snapshot.status = "pausing"; run.status = "正在暂停当前子Agent"; run.events.push("暂停请求：取消当前请求并保留完成阶段"); renderMoaWidget(run); }
				if (parsed.command === "stop") {
					run.pauseRequested = false;
					run.approvalBridge?.close();
					run.status = "正在请求停止";
					run.snapshot.status = "stopping";
					run.events.push("已向 pi-subagents 发送定向停止请求");
					renderMoaWidget(run);
				}
				const method = parsed.command === "pause" ? "stop" : parsed.command;
				const response = await requestMoaRpc(pi.events, method, { id: run.runId }, 60000, randomUUID());
				if (activeMoa !== run || run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
				if (!response.success && parsed.command === "pause") { run.pauseRequested = false; run.snapshot.status = "running"; run.status = "暂停失败，任务仍在运行"; renderMoaWidget(run); }
				const assignmentSummary = run.assignments.length
					? `角色 / 模型：\n${run.assignments.map(([role, model]) => `${role} → ${model}`).join("\n")}\n\n`
					: "";
				if (response.success) {
					run.events.push(`${parsed.command === "pause" ? "暂停响应" : parsed.command === "stop" ? "停止响应" : "状态查询"}：${formatRpcMessage(method, response.data).replace(/\s+/g, " ").slice(0, 240)}`);
					if (run.events.length > 80) run.events.shift();
					renderMoaWidget(run);
				}
				ctx.ui.notify(response.success
					? assignmentSummary + formatRpcMessage(method, response.data)
					: `MoA ${parsed.command}失败：${response.error?.message ?? "pi-subagents RPC不可用"}`, response.success ? "info" : "error");
				return;
			}
			if (!usableModels.length) {
				ctx.ui.notify("没有检测到已认证且可用的模型。请先在Pi模型设置中配置API或登录；MoA不会发起请求。", "warning");
				return;
			}
			if (usableModels.length < 2) {
				ctx.ui.notify("MoA至少需要两个不同的已认证可用模型来生成独立方案；请先配置第二个模型。当前不会发起子任务。", "warning");
				return;
			}
			if (parsed.command === "config") {
				if (!ctx.hasUI) {
					ctx.ui.notify("MoA角色设置需要交互界面，请在 PiAgent 桌面中运行 /moa config。", "warning");
					return;
				}
				const preferences = await chooseMoaRoles(ctx, usableModels);
				if (!preferences) return;
				const checked = validatePreference(preferences, usableModels);
				if (!checked.ok) {
					ctx.ui.notify(checked.error, "warning");
					return;
				}
				try {
					saveMoaPreferences(checked.roles);
					ctx.ui.notify("MoA角色模型已保存到本机偏好文件（只含模型ID，不含API密钥）。", "info");
				} catch (error) {
					ctx.ui.notify(`保存MoA偏好失败：${error instanceof Error ? error.message : String(error)}`, "error");
				}
				return;
			}
			if (!parsed.task) {
				if (!ctx.hasUI) {
					ctx.ui.notify("请提供任务，例如：/moa 分析这个项目的登录流程", "warning");
					return;
				}
				parsed.task = (await ctx.ui.input("MoA任务", "描述你希望多模型分析或实施的工作"))?.trim() ?? "";
			}
			if (!parsed.task) return;
			if (parsed.task.length > MOA_LIMITS.maxTaskChars) {
				ctx.ui.notify("MoA任务超出65536字符上限；完整内容保留，请精简后发送。", "warning");
				return;
			}
			if (activeMoa) {
				ctx.ui.notify("当前会话已有MoA工作流运行中。使用 /moa status 查看，或 /moa stop 请求停止。", "warning");
				return;
			}
			let preferences = parsed.config !== undefined ? parsed.config : readMoaPreferences(ctx.cwd);
			let validation = validatePreference(preferences, usableModels, { requireExecutor: parsed.implement });
			if (!validation.ok) {
				if (!ctx.hasUI || parsed.config !== undefined) {
					ctx.ui.notify(validation.error, "warning");
					return;
				}
				const chosen = await chooseMoaRoles(ctx, usableModels);
				if (!chosen) return;
				const chosenValidation = validatePreference(chosen, usableModels, { requireExecutor: parsed.implement });
				if (!chosenValidation.ok) {
					ctx.ui.notify(chosenValidation.error, "warning");
					return;
				}
				preferences = chosenValidation.roles;
				try {
					saveMoaPreferences(preferences);
				} catch (error) {
					ctx.ui.notify(`保存MoA偏好失败：${error instanceof Error ? error.message : String(error)}`, "error");
					return;
				}
				validation = chosenValidation;
			}
			if (!validation.ok) {
				ctx.ui.notify(validation.error, "warning");
				return;
			}
			let registered: ReturnType<typeof registerMoaRoles> | undefined;
			let dashboard: MoaDashboard | undefined;
			try {
				const { discoverAgentSnapshot } = await import(pathToFileURL(path.join(root, "packages/node_modules/pi-subagents/src/agents/agents.js")).href);
				const { resolveModelScopesForAgent, checkModelScope } = await import(pathToFileURL(path.join(root, "packages/node_modules/pi-subagents/src/runs/shared/model-scope.js")).href);
				const scope = discoverAgentSnapshot(ctx.cwd, "both", ctx.model?.provider).effective.modelScope;
				const blocked = [...validation.roles.proposals, validation.roles.reviewer, validation.roles.final, ...(parsed.implement && validation.roles.executor ? [validation.roles.executor] : [])].filter((role) => resolveModelScopesForAgent(scope, "", ctx.model).some((rule: unknown) => checkModelScope(role.model, rule, "explicit")));
				if (blocked.length) throw new Error(`当前子Agent模型范围不允许所选角色：${blocked.map((role) => `${role.name} → ${role.model}`).join("；")}。请明确授权把所选模型加入子Agent范围，或修改角色模型；未启动任何子任务。`);
				const task = await prepareBossMoaTask(parsed.task, ctx, readBossHandoff);
				registered = registerMoaRoles(pi, validation.roles, parsed.implement);
				const assignments: [string, string][] = [
					...validation.roles.proposals.map((role) => [role.name, role.model] as [string, string]),
					[validation.roles.reviewer.name, validation.roles.reviewer.model],
					[validation.roles.final.name, validation.roles.final.model],
					...(parsed.implement ? [[registered.agents.executor!.label, registered.agents.executor!.model] as [string, string]] : []),
				];
				const roleLabels = new Map<string, string>();
				registered.agents.proposals.forEach((agent, index) => roleLabels.set(agent.agent, validation.roles.proposals[index].name));
				roleLabels.set(registered.agents.reviewer.agent, validation.roles.reviewer.name);
				roleLabels.set(registered.agents.synthesis.agent, registered.agents.synthesis.label);
				roleLabels.set(registered.agents.final.agent, validation.roles.final.name);
				if (registered.agents.executor) roleLabels.set(registered.agents.executor.agent, registered.agents.executor.label);
				dashboard = {
					ctx,
					task: task.title,
					implement: parsed.implement,
					assignments,
					proposalCount: validation.roles.proposals.length,
					reviewer: validation.roles.reviewer.name,
					final: validation.roles.final.name,
					roleLabels,
					status: "正在启动",
					events: [],
					results: [],
					snapshot: {
						v: 1, piSessionId: ctx.sessionManager.getSessionId(), sessionFile: ctx.sessionManager.getSessionFile(), runtimeInstance,
						runId: "", task: task.title, status: "starting", historical: false, implement: parsed.implement,
						round: 0, rounds: validation.roles.forceRounds === false ? -1 : parsed.rounds ?? validation.roles.rounds ?? 1, phase: "preparation",
						roles: [...registered.agents.proposals.map((role) => ({ agent: role.agent, name: role.label, model: role.model, kind: "proposal" as const })),
							{ agent: registered.agents.reviewer.agent, name: registered.agents.reviewer.label, model: registered.agents.reviewer.model, kind: "reviewer" },
							{ agent: registered.agents.synthesis.agent, name: registered.agents.synthesis.label, model: registered.agents.synthesis.model, kind: "reviewer" },
							{ agent: registered.agents.final.agent, name: registered.agents.final.label, model: registered.agents.final.model, kind: "decision" },
							...(registered.agents.executor ? [{ agent: registered.agents.executor.agent, name: registered.agents.executor.label, model: registered.agents.executor.model, kind: "executor" as const }] : [])],
						events: [], results: [], updatedAt: Date.now(),
					},
					persist: (snapshot) => pi.appendEntry(moaEntryType, snapshot),
					recordChild: (record) => pi.appendEntry("subagents:record", record),
				};
				activeMoa = { ...dashboard, registrations: registered.registrations, launchUnconfirmed: true };
				await connectMoaApprovalBridge(activeMoa);
				renderMoaWidget(activeMoa);
				const contextWindow = Math.min(...[
					...validation.roles.proposals.map((role) => modelByKey(ctx, role.model)?.contextWindow ?? 16384),
					modelByKey(ctx, validation.roles.reviewer.model)?.contextWindow ?? 16384,
					modelByKey(ctx, validation.roles.final.model)?.contextWindow ?? 16384,
					...(registered.agents.executor ? [modelByKey(ctx, registered.agents.executor.model)?.contextWindow ?? 16384] : []),
				]);
				const rounds = parsed.rounds ?? validation.roles.rounds ?? 1;
				const agents = registered.agents;
				activeMoa.makeWorkflow = (checkpoint) => createMoaDiscussionWorkflow({ task: task.workflow, agents, implement: parsed.implement, strictJson: parsed.strictJson, rounds, forceRounds: validation.roles.forceRounds, timeoutMinutes: validation.roles.timeoutMinutes, tokenBudget: validation.roles.tokenBudget, contextWindow, checkpoint });
				const workflow = activeMoa.makeWorkflow();
				const response = await requestMoaRpc(pi.events, "spawn", {
					workflowScript: workflow.workflowScript,
					cwd: ctx.cwd,
					context: "fresh",
					async: true,
					timeoutMs: workflow.timeoutMs,
					maxSubagentSpawnsPerRun: workflow.maxSubagentSpawnsPerRun,
					globalConcurrencyLimit: workflow.globalConcurrencyLimit,
					toolBudget: workflow.toolBudget,
					usageBudget: workflow.usageBudget,
				}, 60000, randomUUID());
				if (!response.success && response.timedOut) {
					activeMoa.status = "启动回执未确认";
					activeMoa.snapshot.status = "unconfirmed";
					activeMoa.events.push("未收到启动回执；未自动重试");
					renderMoaWidget(activeMoa);
					registered = undefined;
					ctx.ui.notify("MoA启动回执等待超时，无法确认工作流是否已启动。未自动重试；临时角色注册将保留至会话退出，以避免可能已启动的流程丢失角色。", "warning");
					return;
				}
				if (!response.success) throw new Error(response.error?.message ?? "pi-subagents拒绝启动工作流");
				const runId = readRunId(response.data);
				if (!runId) throw new Error("pi-subagents没有返回可跟踪的异步runId，已拒绝将其标记为启动成功。");
				activeMoa.runId = runId;
				activeMoa.snapshot.runId = runId;
				activeMoa.snapshot.status = "running";
				activeMoa.launchUnconfirmed = false;
				activeMoa.status = "正在运行";
				activeMoa.events.push(`已启动 · ${runId}`);
				renderMoaWidget(activeMoa);
				flushMoaChildEvents(runId);
				startMoaProgress(activeMoa);
				const earlyCompletion = recentMoaCompletions.get(runId);
				if (earlyCompletion) {
					recentMoaCompletions.delete(runId);
					void completeMoaRun(pi, activeMoa, earlyCompletion);
				}
				ctx.ui.notify(`MoA已启动（${runId}）：\n${assignments.map(([role, model]) => `${role} → ${model}`).join("\n")}\n流程：${rounds === -1 || validation.roles.forceRounds === false ? "不限轮次，直到决策模型确认交付" : `${rounds} 轮上限`} · ${validation.roles.proposals.length} 个提案 → ${validation.roles.reviewer.name} 互审 → ${validation.roles.final.name} 决策${parsed.implement ? " → 独立实施 Agent（仅实施者可写）" : "（只读）"}。并发2；${workflow.timeoutMs ? `${workflow.timeoutMs / 60000} 分钟时间预算` : "无父任务时间上限"}；${workflow.usageBudget?.tokens?.hard ? `${workflow.usageBudget.tokens.hard} 非缓存输入与输出token预算（后续角色启动前检查；已发请求可能超出）` : "无非缓存token预算"}。可用 /moa status 查看进度，/moa stop 定向停止。`, "info");
				} catch (error) {
				for (const registration of registered?.registrations ?? []) registration.dispose();
				const failedDashboard = activeMoa && registered && activeMoa.registrations === registered.registrations ? activeMoa : dashboard;
				if (failedDashboard) {
					if ("approvalBridge" in failedDashboard) (failedDashboard as ActiveMoa).approvalBridge?.close();
					failedDashboard.status = "启动失败";
					failedDashboard.snapshot.status = "failed";
					failedDashboard.events.push(error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300));
					renderMoaWidget(failedDashboard);
					lastMoa = failedDashboard;
				}
				activeMoa = undefined;
				ctx.ui.notify(`MoA未能启动：${error instanceof Error ? error.message : String(error)}`, "error");
			}
		},
	});

	pi.events.on("subagent:async-complete", (value) => {
		if (!value || typeof value !== "object") return;
		const event = value as Record<string, unknown> & { runId?: string; id?: string; parentWorkflowRunId?: string };
		const completedId = event.runId ?? event.id;
		if (!activeMoa?.runId) {
			if (typeof completedId === "string") {
				recentMoaCompletions.set(completedId, event);
				if (recentMoaCompletions.size > 32) recentMoaCompletions.delete(recentMoaCompletions.keys().next().value!);
			}
			return;
		}
		if (event.runId !== activeMoa.runId && event.id !== activeMoa.runId) return;
		void completeMoaRun(pi, activeMoa, event);
	});
	pi.events.on("subagent:child-status", (value) => {
		if (!value || typeof value !== "object") return;
		const event = value as { runId?: string; status?: string; label?: string; agent?: string; phase?: string; reason?: string; stepIndex?: number };
		if (typeof event.runId !== "string" || typeof event.status !== "string") return;
		const status = { label: event.label?.trim() || "MoA子任务", status: event.status, agent: event.agent, phase: event.phase, reason: event.reason, stepIndex: event.stepIndex };
		if (activeMoa?.runId === event.runId) {
			showMoaChildEvent(activeMoa, status);
			void synchronizeMoaProgress(activeMoa);
			return;
		}
		const events = pendingMoaChildEvents.get(event.runId) ?? [];
		events.push(status);
		if (events.length > 40) events.shift();
		pendingMoaChildEvents.set(event.runId, events);
		if (pendingMoaChildEvents.size > 8) pendingMoaChildEvents.delete(pendingMoaChildEvents.keys().next().value!);
	});
	const restore = (_event: unknown, ctx: ExtensionContext) => {
		if (activeMoa) {
			stopMoaProgress(activeMoa);
			activeMoa.approvalBridge?.close();
			activeMoa.snapshot.status = "interrupted";
			activeMoa.snapshot.historical = true;
			renderMoaWidget(activeMoa);
			for (const registration of activeMoa.registrations) registration.dispose();
			activeMoa = undefined;
		}
		lastMoa = undefined;
		let snapshot: MoaRunSnapshot | undefined;
		for (const entry of ctx.sessionManager.getBranch()) {
			if (entry.type === "custom" && entry.customType === moaEntryType && entry.data && typeof entry.data === "object") snapshot = entry.data as MoaRunSnapshot;
		}
		if (snapshot?.v !== 1 || typeof snapshot.task !== "string" || typeof snapshot.runId !== "string" || !Array.isArray(snapshot.roles) || !Array.isArray(snapshot.events) || !Array.isArray(snapshot.results)
			|| snapshot.roles.some((role) => !role || typeof role.agent !== "string" || typeof role.name !== "string" || typeof role.model !== "string")
			|| snapshot.events.some((event) => !event || typeof event.text !== "string")) {
			ctx.ui.setWidget(moaStateWidgetKey, undefined);
			ctx.ui.setWidget(moaWidgetKey, undefined);
			return;
		}
	snapshot = { ...snapshot, historical: true, ...(["starting", "running", "pausing", "paused", "resuming", "stopping", "unconfirmed"].includes(snapshot.status) ? { status: "interrupted" as const } : {}) };
		lastMoa = { ctx, task: snapshot.task, implement: snapshot.implement, assignments: snapshot.roles.map((role) => [role.name, role.model]), proposalCount: snapshot.roles.filter((role) => role.kind === "proposal").length,
			reviewer: snapshot.roles.find((role) => role.kind === "reviewer")?.name ?? "审查", final: snapshot.roles.find((role) => role.kind === "decision")?.name ?? "决策",
			roleLabels: new Map(snapshot.roles.map((role) => [role.agent, role.name])), status: snapshot.status === "interrupted" ? "历史工作流已中断；未自动恢复执行" : "历史工作流已结束", events: snapshot.events.map((event) => event.text), results: snapshot.results, runId: snapshot.runId, snapshot };
		renderMoaWidget(lastMoa);
	};
	pi.on("session_start", restore);
	pi.on("session_switch", restore);
	pi.on("session_shutdown", () => {
		if (activeMoa) stopMoaProgress(activeMoa);
		activeMoa?.approvalBridge?.close();
		if (activeMoa) { activeMoa.snapshot.status = "interrupted"; activeMoa.snapshot.historical = true; renderMoaWidget(activeMoa); }
		for (const registration of activeMoa?.registrations ?? []) registration.dispose();
		activeMoa = undefined;
		lastMoa?.ctx.ui.setWidget(moaWidgetKey, undefined);
		lastMoa?.ctx.ui.setWidget(moaStateWidgetKey, undefined);
		lastMoa = undefined;
	});
}

function modelByKey(ctx: ExtensionCommandContext, key: string) {
	const separator = key.indexOf("/");
	return separator > 0 ? ctx.modelRegistry.find(key.slice(0, separator), key.slice(separator + 1)) : undefined;
}

async function chooseMoaRoles(ctx: ExtensionCommandContext, models: ModelOption[]) {
	const countInput = await ctx.ui.input(`提案 Agent 数量（至少 ${MOA_LIMITS.minProposalRoles}）`, "默认 3；数量越多，模型调用与费用越高，可在桌面设置中按需添加");
	if (countInput === undefined) return undefined;
	const count = countInput.trim() ? Number(countInput.trim()) : 3;
	if (!Number.isSafeInteger(count) || count < MOA_LIMITS.minProposalRoles) {
		ctx.ui.notify(`提案 Agent 数量必须是至少 ${MOA_LIMITS.minProposalRoles} 的安全整数。`, "warning");
		return undefined;
	}
	const roles: { proposals: { name: string; model: string }[]; reviewer: { name: string; model: string }; final: { name: string; model: string } } = { proposals: [], reviewer: { name: "", model: "" }, final: { name: "", model: "" } };
	for (let index = 0; index < count; index++) {
		const fallbackName = `方案 ${index + 1}`;
		const inputName = await ctx.ui.input(`第 ${index + 1} 个提案角色名称`, `留空使用“${fallbackName}”`);
		if (inputName === undefined) return undefined;
		const name = inputName.trim() || fallbackName;
		const excluded = index === 1 ? [roles.proposals[0]?.model] : [];
		const model = await chooseMoaModel(ctx, `${name} 使用的模型`, models, excluded);
		if (!model) return undefined;
		roles.proposals.push({ name, model: model.key });
	}
	for (const [key, fallbackName, title] of [["reviewer", "交叉互审", "互审 Agent"], ["final", "决策者 / 汇总", "决策者 Agent"]] as const) {
		const inputName = await ctx.ui.input(`${title}名称`, `留空使用“${fallbackName}”`);
		if (inputName === undefined) return undefined;
		const name = inputName.trim() || fallbackName;
		const model = await chooseMoaModel(ctx, `${name} 使用的模型`, models);
		if (!model) return undefined;
		roles[key] = { name, model: model.key };
	}
	return roles;
}

async function chooseMoaModel(ctx: ExtensionCommandContext, title: string, models: ModelOption[], excluded: (string | undefined)[] = []) {
	const options = models.filter((model) => !excluded.includes(model.key));
	const selected = await ctx.ui.select(`${title}（仅列已认证可用模型）`, options.map((model) => model.label));
	return options.find((candidate) => candidate.label === selected);
}

function flushMoaChildEvents(runId: string): void {
	const pending = pendingMoaChildEvents.get(runId);
	pendingMoaChildEvents.delete(runId);
	if (pending && activeMoa) for (const event of pending) showMoaChildEvent(activeMoa, event);
}

function showMoaChildEvent(run: ActiveMoa, event: MoaChildEvent): void {
	const role = run.snapshot.roles.find((role) => role.agent === event.agent);
	const model = role?.model ?? run.assignments.find(([label]) => label === event.label)?.[1];
	const round = Number(event.label.match(/^第(\d+)轮/)?.[1] ?? 1);
	const phaseName = event.phase === "execution" ? "execution" : event.phase === "audit" ? "audit" : role?.kind === "decision" ? "decision" : role?.kind === "reviewer" ? "review" : "discussion";
	const childId = typeof event.stepIndex === "number" ? `${run.runId}:${event.stepIndex}` : undefined;
	const existing = childId ? run.snapshot.events.find((progress) => progress.childId === childId && progress.state !== "output") : undefined;
	// The upstream start announcement may arrive after a persisted real status.
	// Do not append a duplicate card or replace completed/tool progress with start.
	if (existing && event.status === "started") return;
	if (event.status === "started") { run.snapshot.round = round; run.snapshot.phase = phaseName; }
	const state = event.status === "started" ? "开始运行" : event.status === "stopping" ? "正在停止" : "已停止";
	const phase = event.phase ? ` · 阶段 ${event.phase}` : "";
	const reason = event.reason ? ` · ${event.reason.slice(0, 100)}` : "";
	run.events.push(`${event.label}${phase}：${state}${model ? ` · ${model}` : ""}${reason}`);
	const progress = { at: Date.now(), round, phase: phaseName, role: role?.name ?? event.label, state: event.status, text: `${event.label}：${state}${model ? ` · ${model}` : ""}${reason}`, ...(childId ? { childId } : {}) };
	if (existing) Object.assign(existing, progress); else run.snapshot.events.push(progress);
	if (run.snapshot.events.length > 80) run.snapshot.events.shift();
	if (run.events.length > 80) run.events.shift();
	renderMoaWidget(run);
}

function renderMoaWidget(run: MoaDashboard): void {
	// A session switch mutates the shared manager; old async callbacks must not write into its new branch.
	if (run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
	run.snapshot.results = [...run.results];
	run.snapshot.updatedAt = Date.now();
	run.ctx.ui.setWidget(moaStateWidgetKey, [JSON.stringify(run.snapshot)], { placement: "aboveEditor" });
	run.persist?.(JSON.parse(JSON.stringify(run.snapshot)));
	const flow = `${run.proposalCount} 个方案 → ${run.reviewer} 互审 → ${run.final} 决策${run.implement ? "并实施" : "（只读）"}`;
	const lines = [
		`运行状态：${run.status}${run.runId ? ` · ${run.runId}` : ""}`,
		`任务：${run.task.replace(/\s+/g, " ").slice(0, 260)}`,
		`流程：${flow}`,
		"角色与模型：",
		...run.assignments.map(([role, model]) => `${role} → ${model}`),
		"阶段进展：",
		...(run.events.length ? run.events.slice(-40) : ["等待 Agent 阶段事件"]),
		...(run.results.length ? ["各 Agent 输出摘要：", ...run.results] : []),
	];
	run.ctx.ui.setWidget(moaWidgetKey, lines, { placement: "aboveEditor" });
}

function stopMoaProgress(run: ActiveMoa): void {
	if (run.progressTimer) clearInterval(run.progressTimer);
	run.progressTimer = undefined;
}

function startMoaProgress(run: ActiveMoa): void {
	stopMoaProgress(run);
	run.progressSeen = new Map();
	void synchronizeMoaProgress(run);
	run.progressTimer = setInterval(() => { void synchronizeMoaProgress(run); }, 1000);
	run.progressTimer.unref?.();
}

async function synchronizeMoaProgress(run: ActiveMoa): Promise<void> {
	if (!run.runId || run.progressReading || activeMoa !== run || run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
	const requestedRunId = run.runId;
	const current = () => activeMoa === run && run.runId === requestedRunId && run.ctx.sessionManager.getSessionId() === run.snapshot.piSessionId;
	run.progressReading = true;
	try {
		const status = await readOwnedMoaStatus({ directory: path.join(process.env.PI_SUBAGENTS_TEMP_ROOT!, "async-subagent-runs", requestedRunId), tempRoot: process.env.PI_SUBAGENTS_TEMP_ROOT!, runId: requestedRunId, parentSessionId: run.snapshot.piSessionId, parentSessionFile: run.snapshot.sessionFile! });
		if (!current()) return;
		let changed = false;
		for (const [index, step] of status.steps.entries()) {
			const progress = moaStepProgress(step, index, requestedRunId, run.snapshot.roles);
			if (!progress) continue;
			if (typeof step.sessionFile === "string" && typeof step.runId === "string") {
				try { progress.childSessionPath = await ownedMoaChildSessionPath({ sessionFile: step.sessionFile, parentSessionFile: run.snapshot.sessionFile!, runId: step.runId }); } catch { /* Child file is persisted lazily; never publish an unvalidated path. */ }
			}
			if (!current()) return;
			const fingerprint = JSON.stringify(progress);
			const needsOutput = ["completed", "failed", "stopped"].includes(step.status) && progress.childSessionPath && !run.stageOutputs?.has(index);
			if (run.progressSeen?.get(index) === fingerprint && !needsOutput) continue;
			run.progressSeen?.set(index, fingerprint);
			const existing = run.snapshot.events.find((event) => event.childId === progress.childId && event.state !== "output");
			if (existing) Object.assign(existing, progress); else run.snapshot.events.push(progress);
			if (run.snapshot.events.length > 80) run.snapshot.events.shift();
			if (step.status === "running") { run.snapshot.round = progress.round; run.snapshot.phase = progress.phase; }
			if (needsOutput) {
				const native = await readOwnedMoaSession({ sessionFile: progress.childSessionPath, parentSessionFile: run.snapshot.sessionFile!, runId: step.runId });
				if (!current()) return;
				const output = native.output || (typeof step.error === "string" ? step.error : "未提供有效角色文本");
				run.stageOutputs ??= new Map();
				run.stageOutputs.set(index, `${step.label ?? progress.role} [${step.status}]：\n${output.slice(-5000)}`);
				if (run.stageOutputs.size > 40) run.stageOutputs.delete(Math.min(...run.stageOutputs.keys()));
				run.results = [...(run.reusedResults ?? []), ...[...run.stageOutputs.entries()].sort(([a], [b]) => a - b).map(([, output]) => output)];
				run.snapshot.events.push({ ...progress, state: "output", resultStatus: step.status, text: output.slice(-1000) });
				if (run.snapshot.events.length > 80) run.snapshot.events.shift();
				recordMoaChild(run, { id: progress.childId, type: progress.role, description: run.task, status: step.status === "completed" ? "completed" : "error", result: native.output, childSessionPath: progress.childSessionPath, ...(typeof step.error === "string" ? { error: step.error } : {}), completedAt: step.lastActivityAt ?? Date.now() });
			}
			changed = true;
		}
		if (changed && current()) renderMoaWidget(run);
	} catch (error) {
		if (current() && !(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
			const message = `真实角色进度暂不可读取：${error instanceof Error ? error.message : String(error)}`;
			if (!run.events.includes(message)) { run.events.push(message); renderMoaWidget(run); }
		}
	} finally { run.progressReading = false; }
}

async function completeMoaRun(pi: ExtensionAPI, run: ActiveMoa, event: Record<string, unknown>): Promise<void> {
	if (run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
	if (run.completing) return;
	run.completing = true;
	stopMoaProgress(run);
	await synchronizeMoaProgress(run);
	run.approvalBridge?.close();
	const state = typeof event.state === "string" ? event.state : "";
	let results = Array.isArray(event.results) ? event.results : [];
	let recovered: Awaited<ReturnType<typeof recoverMoaChildResults>> = [];
	// Completion notifications can omit the failure reason or contain "(no output)"
	// even while the owned status and native child session retain the real evidence.
	if (run.runId) {
		try {
			recovered = await recoverMoaChildResults({ directory: path.join(process.env.PI_SUBAGENTS_TEMP_ROOT!, "async-subagent-runs", run.runId), tempRoot: process.env.PI_SUBAGENTS_TEMP_ROOT!, runId: run.runId, parentSessionFile: run.snapshot.sessionFile!, parentSessionId: run.snapshot.piSessionId });
			if (recovered.length) results = recovered.map((result, index) => ({ ...(results[index] && typeof results[index] === "object" ? results[index] as Record<string, unknown> : {}), ...result }));
			for (const result of recovered) if (result.recoveryError) run.events.push(`子会话记录恢复失败：${result.recoveryError}`);
		} catch (error) {
			run.events.push(`子会话记录恢复失败：${error instanceof Error ? error.message : String(error)}`);
		}
	}
	if (activeMoa !== run || run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
	const currentResults = results.map((value, index) => {
		if (!value || typeof value !== "object") return `Agent ${index + 1}：结果格式无法识别`;
		const result = value as Record<string, unknown>;
		const agent = typeof result.agent === "string" ? result.agent : `Agent ${index + 1}`;
		const label = run.roleLabels.get(agent) ?? agent;
		const status = typeof result.status === "string" ? result.status : typeof result.success === "boolean" ? result.success ? "成功" : "失败" : "完成";
		const output = typeof result.output === "string" && result.output ? result.output : typeof result.summary === "string" ? result.summary : "";
		const summary = [output, typeof result.error === "string" ? result.error : ""].filter(Boolean).join("\n") || "未提供文本摘要";
		const completion = moaCompletionStatus({ state: result.stopped === true ? "stopped" : result.status, success: result.success, results: [result] });
		const childStatus = completion === "failed" ? "error" : completion;
		const childSessionPath = typeof result.sessionPath === "string" ? result.sessionPath : typeof result.sessionFile === "string" ? result.sessionFile : undefined;
		const id = `${run.runId}:${typeof result.index === "number" ? result.index : index}`;
		if (childSessionPath) for (const progress of run.snapshot.events) if (progress.childId === id) progress.childSessionPath = childSessionPath;
		const model = run.snapshot.roles.find((role) => role.agent === agent)?.model;
		const progress = moaStepProgress(result, typeof result.index === "number" ? result.index : index, run.runId!, run.snapshot.roles);
		if (progress) {
			const existing = run.snapshot.events.find((entry) => entry.childId === id && entry.state !== "output");
			if (existing) { progress.phase = existing.phase; progress.round = existing.round; }
			if (existing) Object.assign(existing, progress, childSessionPath ? { childSessionPath } : {}); else run.snapshot.events.push({ ...progress, ...(childSessionPath ? { childSessionPath } : {}) });
			if (run.snapshot.events.length > 80) run.snapshot.events.shift();
		}
		recordMoaChild(run, { id, type: label, description: `${run.task} · ${model ?? ""}`, status: childStatus, result: summary, ...(childSessionPath ? { childSessionPath } : {}), ...(typeof result.error === "string" ? { error: result.error } : {}), completedAt: Date.now() });
		return `${label} [${status}]：${summary.replace(/\s+/g, " ").slice(0, 1200)}`;
	});
	run.results = [...(run.reusedResults ?? []), ...currentResults];
	if (run.pauseRequested && ["stopped", "cancelled", "canceled"].includes(state)) {
		try {
			const status = await readOwnedMoaStatus({ directory: path.join(process.env.PI_SUBAGENTS_TEMP_ROOT!, "async-subagent-runs", run.runId!), tempRoot: process.env.PI_SUBAGENTS_TEMP_ROOT!, runId: run.runId!, parentSessionId: run.snapshot.piSessionId, parentSessionFile: run.snapshot.sessionFile! });
			if (activeMoa !== run || run.ctx.sessionManager.getSessionId() !== run.snapshot.piSessionId) return;
			const checkpoints = Array.isArray(status.workflow?.emits) ? status.workflow.emits : [];
			const restored = restorePausedMoa(checkpoints.at(-1), recovered, run.snapshot);
			run.checkpoint = restored.checkpoint;
			run.reusedResults = [...(run.reusedResults ?? []), ...restored.previews].slice(-40);
			run.snapshot.status = "paused"; run.status = "已暂停；完成阶段和原任务保留"; run.completing = false;
			run.events.push("当前子Agent已取消。恢复会重试未完成阶段，不重做已完成阶段。"); renderMoaWidget(run);
			return;
		} catch (error) { run.events.push(error instanceof Error ? error.message : String(error)); }
	}
	run.snapshot.status = moaCompletionStatus({ ...event, results });
	run.status = run.snapshot.status === "completed" ? "已完成" : run.snapshot.status === "stopped" ? "已停止" : "执行失败或部分完成";
	run.snapshot.phase = "finished";
	if (!run.results.length && typeof event.summary === "string") run.results.push(event.summary.replace(/\s+/g, " ").slice(0, 1000));
	run.events.push(`工作流结束：state=${state || "未知"} · 成功=${String(event.success ?? "未报告")}`);
	for (const registration of run.registrations) registration.dispose();
	if (activeMoa === run) activeMoa = undefined;
	lastMoa = run;
	renderMoaWidget(run);
}

function recordMoaChild(run: MoaDashboard, record: Record<string, unknown> & { id: string }): void {
	run.recordedChildren ??= new Set();
	if (run.recordedChildren.has(record.id)) return;
	run.recordedChildren.add(record.id);
	run.recordChild?.(record);
}

function readRunId(value: unknown): string | undefined {
	if (!value || typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	const details = record.details && typeof record.details === "object" ? record.details as Record<string, unknown> : undefined;
	for (const candidate of [record.runId, record.id, details?.runId, details?.asyncId]) if (typeof candidate === "string" && candidate) return candidate;
	return undefined;
}

function formatRpcMessage(method: "status" | "stop", data: unknown): string {
	if (!data) return method === "stop" ? "已发送停止请求。" : "当前没有可显示的MoA状态。";
	if (typeof data === "string") return data;
	if (typeof data === "object" && data !== null) {
		const record = data as { text?: unknown; content?: unknown };
		if (typeof record.text === "string") return record.text.slice(0, 4000);
		if (Array.isArray(record.content)) {
			const lines = record.content.flatMap((item) => item && typeof item === "object" && "text" in item && typeof item.text === "string" ? [item.text] : []);
			if (lines.length) return lines.join("\n").slice(0, 4000);
		}
	}
	try {
		return JSON.stringify(data, null, 2).slice(0, 4000);
	} catch {
		return method === "stop" ? "已发送停止请求。" : "已读取MoA状态。";
	}
}
