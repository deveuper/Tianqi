export const MOA_LIMITS = Object.freeze({
	maxTaskChars: 65536,
	minProposalRoles: 2,
	maxConcurrent: 2,
	timeoutMs: 15 * 60 * 1000,
	globalConcurrencyLimit: 2,
	toolBudget: Object.freeze({ soft: 24, hard: 36 }),
	usageBudget: Object.freeze({ tokens: Object.freeze({ soft: 40000, hard: 60000 }) }),
});

/** Keep raw output and native messages while rejecting an incomplete terminal reply. */
export function validateMoaRoleResult(result) {
	if (!result || typeof result !== "object") return result;
	const children = Array.isArray(result.results) ? result.results : [result];
	const exhausted = children.some((child) => {
		const terminal = Array.isArray(child?.messages) ? [...child.messages].reverse().find((message) => message?.role === "assistant") : undefined;
		return (child?.stopReason ?? terminal?.stopReason) === "length" || child?.finishReason === "length";
	});
	const output = typeof result.output === "string" ? result.output : typeof result.finalOutput === "string" ? result.finalOutput : "";
	const pseudoToolOnly = /^\s*<tool_call>[\s\S]*<\/tool_call>\s*$/.test(output);
	if (!exhausted && !pseudoToolOnly) return result;
	return { ...result, ok: false, success: false, status: "failed", error: exhausted ? "MoA角色输出达到长度上限，原始输出不完整；完整原文与会话仍保留，未进入后续决策。" : "MoA角色仅返回伪工具调用文本，没有有效方案；原始输出与会话仍保留。" };
}

function withMoaResultIntegrity(script, checkpoint) {
	return `const validateRoleResult = (${validateMoaRoleResult.toString()});
const ensureRoleResult = (result) => { const validated = validateRoleResult(result); if (validated !== result) throw new Error(validated.error); return validated; };
const checkpoint = ${literal(checkpoint ?? { v: 1, round: 1, previousDecision: "", previousReview: "", completed: {} })};
const publishCheckpoint = () => { if (typeof emit === "function") emit(checkpoint); };
const remember = (key, result) => { const checked = ensureRoleResult(result); if (checked.ok) { checkpoint.completed[key] = { ok: true, output: String(checked.output ?? "") }; publishCheckpoint(); } return checked; };
const checkedRuns = {
  run: (key, spec) => checkpoint.completed[key] ? Promise.resolve(checkpoint.completed[key]) : runs.run(key, spec).then((result) => remember(key, result)),
  all: (specs) => {
    const missing = specs.filter((spec) => !checkpoint.completed[spec.key]);
    const attempted = {};
    return (missing.length ? runs.all(missing).then((results) => results.forEach((result, index) => { attempted[missing[index].key] = remember(missing[index].key, result); })) : Promise.resolve()).then(() => specs.map((spec) => checkpoint.completed[spec.key] ?? attempted[spec.key] ?? { ok: false, output: "", error: "MoA role did not complete." }));
  }
};
publishCheckpoint();
${script}`;
}

/** Checkpoints come only from the owned upstream workflow status, never from model prose. */
export function readMoaCheckpoint(value) {
	if (!value || value.v !== 1 || !Number.isSafeInteger(value.round) || value.round < 1 || typeof value.previousDecision !== "string" || typeof value.previousReview !== "string" || !value.completed || typeof value.completed !== "object" || Array.isArray(value.completed)) throw new Error("MoA暂停状态缺失或无效，原会话证据保留，未自动重新运行。");
	for (const [key, result] of Object.entries(value.completed)) if (!/^(?:proposal-\d+|cross-review|final|r\d+-(?:proposal-\d+|review|decision|execution|audit|acceptance)|final-audit)$/.test(key) || !result || result.ok !== true || typeof result.output !== "string") throw new Error("MoA暂停角色结果无效。");
	if (value.pendingExecution && (typeof value.pendingExecution.key !== "string" || !/^r\d+-execution$/.test(value.pendingExecution.key) || !value.pendingExecution.spec || typeof value.pendingExecution.spec.agent !== "string" || typeof value.pendingExecution.spec.task !== "string")) throw new Error("MoA暂停实施状态无效。");
	return value;
}

function assertPendingExecution(saved, implement, executor, rounds) {
	const pending = saved.pendingExecution;
	if (!pending) return;
	// A writer may overlap the following discussion, including the final audit
	// after the last numbered round. A checkpoint cannot grant a writer role.
	const allowed = [saved.round, saved.round - 1].some((round) =>
		round > 0 && (rounds === -1 || round <= rounds) && pending.key === `r${round}-execution`);
	if (implement !== true || !executor?.agent || pending.spec.agent !== executor.agent || pending.spec.phase !== "execution"
		|| !allowed) throw new Error("MoA暂停实施状态与当前授权角色或轮次不符，未恢复执行。");
}

/** runs.all emits its checkpoint only after the entire proposal batch settles.
 * Fill gaps exclusively from recoverMoaChildResults' owned native sessions. */
export function restorePausedMoa(value, recovered, snapshot) {
	const saved = readMoaCheckpoint(value);
	assertPendingExecution(saved, snapshot.implement, snapshot.roles.find((role) => role.kind === "executor"), snapshot.rounds);
	const completed = { ...saved.completed };
	const proposals = snapshot.roles.filter((role) => role.kind === "proposal");
	const simple = snapshot.rounds === 1 && !snapshot.implement;
	const previews = [];
	for (const child of recovered) {
		if (child.parentWorkflowRunId !== snapshot.runId || !child.runId || !child.sessionFile || child.recoveryError
			|| child.status !== "completed" || child.stopReason !== "stop" || child.error || child.success === false || child.ok === false
			|| child.contextOverflow || child.timedOut || child.outputState === "absent"
			|| typeof child.output !== "string" || !child.output.trim() || validateMoaRoleResult(child) !== child) continue;
		const role = snapshot.roles.find((item) => item.agent === child.agent);
		if (!role) continue;
		const key = child.workflowKey;
		if (role.kind === "proposal") {
			const index = proposals.indexOf(role);
			if (key !== (simple ? `proposal-${index + 1}` : `r${saved.round}-proposal-${index}`)) continue;
			completed[key] ??= { ok: true, output: child.output };
		}
		if (Object.hasOwn(completed, key)) previews.push(`${role.name} [completed]：${completed[key].output.replace(/\s+/g, " ").slice(0, 1200)}`);
	}
	return { checkpoint: { ...saved, completed }, previews };
}

/** A finished runner is not evidence that every model stage succeeded. */
export function moaCompletionStatus(event) {
	const results = Array.isArray(event.results) ? event.results.map(validateMoaRoleResult) : [];
	if (["stopped", "cancelled", "canceled"].includes(event.state)) return "stopped";
	if (event.success === false || results.some((item) => item && typeof item === "object" && (item.success === false || item.outputState === "absent" || ["failed", "error", "partial", "timed-out", "stopped", "cancelled"].includes(item.status) || item.contextOverflow || item.timedOut))) return "failed";
	return event.success === true || ["complete", "completed"].includes(event.state) ? "completed" : "failed";
}

/** Validate the complete final text. Never salvage a fenced/suffixed JSON fragment. */
export function parseStrictMoaJson(output, decision = false) {
	if (typeof output !== "string" || !output.trim()) throw new Error("MoA严格JSON校验失败：最终输出为空。");
	let value;
	try { value = JSON.parse(output); } catch { throw new Error("MoA严格JSON校验失败：最终原文不是完整JSON；原始内容保留在子会话中。"); }
	if (decision && (!value || typeof value !== "object" || Array.isArray(value) || typeof value.ready !== "boolean" || typeof value.reason !== "string" || !value.reason.trim() || typeof value.decision !== "string" || !value.decision.trim())) throw new Error("MoA决策JSON校验失败：需要有效的 ready、reason 和 decision 字段。");
	return value;
}

const FINAL_ROLES = Object.freeze([
	{ key: "reviewer", label: "交叉互审" },
	{ key: "final", label: "汇总 / 决策者" },
]);

export function createRoleDefinition(role, model, implementation = false, prompt = "", thinking) {
	if (thinking !== undefined && !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(thinking)) throw new Error("MoA角色思考强度无效。");
	const canEdit = (role === "final" || role === "executor") && implementation;
	const synthesis = role === "synthesis";
	return {
		description: `PiAgent MoA ${role}`,
		model,
		...(thinking !== undefined ? { thinking } : {}),
		tools: synthesis ? [] : canEdit ? ["read", "grep", "find", "ls", "write", "edit", "bash"] : ["read", "grep", "find", "ls"],
		systemPromptMode: "replace",
		systemPrompt: (canEdit
			? "你是PiAgent MoA唯一有文件编辑和验证权限的最后阶段。先综合方案和互审结论，再按用户任务实施。仅在用户项目内做任务必需修改，可用Pi授予的bash工具运行相关本地验证，并如实区分流程完成与任务验收，不声称未运行的测试已通过。不要调用MCP/网络服务，不做提交、发布、删除等外部或破坏性操作；遇到高风险、不清楚或需外部权限的操作时停止并报告。"
			: synthesis ? "你是PiAgent MoA方案互审角色。此阶段工具白名单为空；只对已经完整传入的方案与证据做交叉审查，指出遗漏、矛盾和需要后续实施验证的内容。不要调查运行器或工作流内部文件，不把方案或计划当作已完成的验证。"
			: "你是PiAgent MoA只读分析角色。你的工具白名单不包含任何文件写入、命令行或网络工具。只依据当前项目可读证据完成分配的方案、互审或总结，不要修改文件。搜索优先限定当前项目或明确参考子目录；禁止无范围扫描项目上级/软件安装目录。项目为空时直接报告缺少文件并给出方案，不要调查运行器、会话或配置内部文件，也不要为普通分析向主管重复询问目标。") + (prompt ? `\n用户设定的专业方向：\n${prompt}` : ""),
		inheritProjectContext: true,
		inheritGlobalContext: false,
		inheritSkills: false,
		defaultContext: "fresh",
		defaultAsync: false,
		acceptanceRole: canEdit ? "writer" : "read-only",
	};
}

export function modelKey(model) {
	if (!model || typeof model.provider !== "string" || typeof model.id !== "string") return "";
	return `${model.provider}/${model.id}`;
}

/** CLI configuration edits only the selected default, preserving desktop templates and overrides. */
export function updateMoaDefaultPreferences(current, preferences) {
	if (current === undefined) return preferences;
	if (!current || typeof current !== "object" || Array.isArray(current)) throw new Error("MoA 配置损坏；原文件已保留。");
	if (current.schemaVersion === undefined) return preferences;
	if (current.schemaVersion !== 2) throw new Error("不支持此 MoA 配置版本；原文件已保留。");
	if (!Array.isArray(current.templates)) throw new Error("MoA 模板库损坏；原文件已保留。");
	const selected = current.templates.find((template) => template?.id === current.defaultTemplateId);
	if (!selected) throw new Error("MoA 默认模板不存在；原文件已保留。");
	return { ...current, templates: current.templates.map((template) => template === selected ? { ...template, preferences } : template) };
}

export function listUsableModels(registry) {
	if (!registry || typeof registry.getAvailable !== "function") return [];
	return registry.getAvailable()
		.filter((model) => modelKey(model) && registry.hasConfiguredAuth?.(model))
		.map((model) => ({
			key: modelKey(model),
			label: `${model.provider}/${model.id}${model.name && model.name !== model.id ? ` (${model.name})` : ""}`,
		}));
}

function readRoleModel(role) {
	return typeof role === "string" ? role : role?.model;
}

function readRoleName(role, fallback) {
	return typeof role?.name === "string" ? role.name.trim() : fallback;
}

export function validateRoleModels(config, usableModels, { requireExecutor = false } = {}) {
	if (!config || typeof config !== "object" || Array.isArray(config)) {
		return { ok: false, error: "请运行 /moa config，设置 MoA 角色与已认证模型。" };
	}
	const proposals = Array.isArray(config.proposals) ? config.proposals : [
		{ name: "方案一", model: config.proposalA },
		{ name: "方案二", model: config.proposalB },
	];
	if (proposals.length < MOA_LIMITS.minProposalRoles) {
		return { ok: false, error: `MoA至少需要配置 ${MOA_LIMITS.minProposalRoles} 个提案角色。` };
	}
	const normalized = {
		proposals: proposals.map((role, index) => ({
			name: readRoleName(role, `方案 ${index + 1}`),
			model: readRoleModel(role) ?? "",
		})),
		reviewer: {
			name: readRoleName(config.reviewer, typeof config.reviewerName === "string" ? config.reviewerName.trim() : "交叉互审"),
			model: readRoleModel(config.reviewer) ?? config.reviewer,
		},
		final: {
			name: readRoleName(config.final, typeof config.finalName === "string" ? config.finalName.trim() : "决策者 / 汇总"),
			model: readRoleModel(config.final) ?? config.final,
		},
	};
	const allRoles = [...normalized.proposals, normalized.reviewer, normalized.final];
	if (config.executor !== undefined) {
		normalized.executor = { name: readRoleName(config.executor, "实施 Agent"), model: readRoleModel(config.executor) ?? "" };
		allRoles.push(normalized.executor);
	}
	if (requireExecutor && !normalized.executor?.model) return { ok: false, error: "实施模式需要先选择独立实施角色和模型。" };
	if (config.rounds !== undefined) {
		if (!Number.isSafeInteger(config.rounds) || (config.rounds !== -1 && config.rounds < 1)) return { ok: false, error: "讨论轮数必须为正整数或 -1（不限轮次）。" };
		normalized.rounds = config.rounds;
	}
	for (const key of ["forceRounds", "timeoutMinutes", "tokenBudget"]) {
		if (config[key] === undefined) continue;
		if (key === "forceRounds" ? typeof config[key] !== "boolean" : !Number.isSafeInteger(config[key]) || config[key] < 0 || config[key] > (key === "timeoutMinutes" ? 1440 : 100_000_000)) return { ok: false, error: "MoA 停止规则或预算无效。" };
		normalized[key] = config[key];
	}
	const rawRoles = [...proposals, config.reviewer, config.final, ...(config.executor !== undefined ? [config.executor] : [])];
	for (const [index, raw] of rawRoles.entries()) {
		if (raw?.prompt !== undefined && (typeof raw.prompt !== "string" || raw.prompt.length > 8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(raw.prompt))) return { ok: false, error: "MoA 角色方向无效。" };
		if (raw?.prompt?.trim()) allRoles[index].prompt = raw.prompt.trim();
		if (raw?.thinking !== undefined) {
			if (!["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(raw.thinking)) return { ok: false, error: "MoA角色思考强度无效。" };
			allRoles[index].thinking = raw.thinking;
		}
	}
	const available = new Set(usableModels.map((model) => model.key));
	if (allRoles.some((role) => !role.name || role.name.length > 40 || /[\u0000-\u001f]/.test(role.name) || typeof role.model !== "string" || !(role === normalized.executor && !requireExecutor) && !available.has(role.model))) {
		return { ok: false, error: "MoA角色名称无效，或所选模型不再是当前已认证可用模型。请运行 /moa config 修复。" };
	}
	const names = allRoles.map(({ name }) => name.toLocaleLowerCase());
	if (new Set(names).size !== names.length) return { ok: false, error: "MoA角色名称不能重复。" };
	if (new Set(normalized.proposals.map(({ model }) => model)).size < 2) {
		return { ok: false, error: "至少两个提案角色需要使用不同的已认证模型。" };
	}
	return { ok: true, roles: normalized };
}

export function parseMoaArgs(rawArgs) {
	const trimmed = String(rawArgs ?? "").trim();
	if (["config", "models", "status", "stop", "pause", "resume"].includes(trimmed)) return { command: trimmed };
	if (!trimmed || /^(?:开始|启动|运行|准备运行\s*moa|start|run)$/i.test(trimmed)) return { command: "prepare" };
	const implement = /(?:^|\s)--implement(?:\s|$)/.test(trimmed);
	const strictJson = /(?:^|\s)--strict-json(?:\s|$)/.test(trimmed);
	const roundsMatch = trimmed.match(/(?:^|\s)--rounds(?:\s+|=)(\S+)/);
	const hasRounds = /(?:^|\s)--rounds(?:\s|=|$)/.test(trimmed);
	const rounds = roundsMatch ? Number(roundsMatch[1]) : hasRounds ? NaN : undefined;
	const configMatch = trimmed.match(/(?:^|\s)--config=([A-Za-z0-9_-]+)(?=\s|$)/);
	let config;
	let configError;
	if (/(?:^|\s)--config(?:=|\s|$)/.test(trimmed)) {
		try {
			if (!configMatch || configMatch[1].length > 200_000) throw new Error("配置参数无效");
			config = JSON.parse(Buffer.from(configMatch[1], "base64url").toString("utf8"));
		} catch { configError = "MoA 本轮配置无效，请重新打开配置。"; }
	}
	const task = trimmed.replace(/(?:^|\s)--implement(?=\s|$)/g, " ").replace(/(?:^|\s)--strict-json(?=\s|$)/g, " ").replace(/(?:^|\s)--rounds(?:\s+|=)\S+/g, " ").replace(/(?:^|\s)--config=\S+/g, " ").trim();
	if (!task || /^(?:开始|启动|运行|准备运行\s*moa|start|run)$/i.test(task)) return { command: "prepare" };
	return { command: "run", task, implement, ...(strictJson ? { strictJson: true } : {}), ...(hasRounds ? { rounds } : {}), ...(config !== undefined ? { config } : {}), ...(configError ? { configError } : {}) };
}

/** Reuses pi-subagents' bounded workflow runner; the decision role stays read-only. */
export function createMoaDiscussionWorkflow({ task, agents, implement = false, strictJson = false, rounds = 1, forceRounds = true, timeoutMinutes, tokenBudget, contextWindow = 32768, checkpoint }) {
	if (!Number.isSafeInteger(rounds) || (rounds !== -1 && rounds < 1)) throw new Error("讨论轮数必须为正整数或 -1（不限轮次）；每轮都会产生模型用量。");
	const untilDecision = rounds === -1 || forceRounds === false;
	if (checkpoint?.pendingExecution) assertPendingExecution(readMoaCheckpoint(checkpoint), implement, agents?.executor, untilDecision ? -1 : rounds);
	const baseline = createMoaWorkflow({ task, agents, implement: false, strictJson, contextWindow, checkpoint });
	if (timeoutMinutes !== undefined && (!Number.isSafeInteger(timeoutMinutes) || timeoutMinutes < 0 || timeoutMinutes > 1440)) throw new Error("时间预算无效。");
	if (tokenBudget !== undefined && (!Number.isSafeInteger(tokenBudget) || tokenBudget < 0 || tokenBudget > 100_000_000)) throw new Error("token 预算无效。");
	baseline.timeoutMs = (timeoutMinutes ?? (untilDecision ? 0 : 15)) * 60_000 || undefined;
	baseline.usageBudget = tokenBudget === 0 ? undefined : tokenBudget === undefined ? MOA_LIMITS.usageBudget : { tokens: { soft: Math.floor(tokenBudget * 0.8), hard: tokenBudget } };
	if (untilDecision) baseline.toolBudget = undefined;
	if (rounds === 1 && !implement && !untilDecision) return baseline;
	if (implement && (!agents.executor || !/^[a-z0-9-]{1,64}$/.test(agents.executor.agent))) throw new Error("实施模式需要独立的执行角色。");
	return { ...baseline, maxSubagentSpawnsPerRun: untilDecision ? Number.MAX_SAFE_INTEGER : Math.min(Number.MAX_SAFE_INTEGER, rounds * (agents.proposals.length + 2 + (implement ? 3 : 0)) + (implement ? 1 : 0)), workflowScript: withMoaResultIntegrity(`
const goal = ${literal(task.trim())};
const roles = ${literal(agents.proposals)};
const reviewer = ${literal(agents.reviewer)};
const synthesis = ${literal(agents.synthesis ?? agents.reviewer)};
const decisionMaker = ${literal(agents.final)};
const executor = ${literal(implement ? agents.executor : null)};
// Relay complete evidence. Pi owns context compaction and the runner enforces token budgets.
const compact = (value) => String(value ?? "");
const transcript = [];
const retain = (entry) => { transcript.push(entry); if (transcript.length > 32) transcript.shift(); };
const untilDecision = ${untilDecision};
const parseJson = (${parseStrictMoaJson.toString()});
const decisionState = (output) => {
  const text = ${strictJson} ? output : String(output ?? "").trim().replace(/^\x60\x60\x60(?:json)?\\s*/i, "").replace(/\\s*\x60\x60\x60$/, "");
  return parseJson(text, true);
};
let previousDecision = checkpoint.previousDecision;
let previousReview = checkpoint.previousReview;
let pendingExecution = checkpoint.pendingExecution ? checkedRuns.run(checkpoint.pendingExecution.key, checkpoint.pendingExecution.spec) : undefined;
let execution = checkpoint.execution;
let decision;
let completedRounds = checkpoint.round - 1;
let accepted = false;
for (let round = checkpoint.round; untilDecision || round <= ${rounds}; round++) {
  const proposals = await checkedRuns.all(roles.map((role, index) => ({ key: "r" + round + "-proposal-" + index, agent: role.agent, label: "第" + round + "轮 · " + role.label, phase: "discussion", task: "第" + round + "轮群聊讨论：只读检查项目，根据先前决定和互审修正方案，指出证据、分歧及下一步。\\n任务：" + goal + "\\n上一轮决定：" + previousDecision + "\\n上一轮审查：" + previousReview })));
  const discussion = { round, phase: "discussion", messages: proposals.map((item, index) => ({ role: roles[index].label, model: roles[index].model, ok: item.ok, text: compact(item.output), error: item.error })) };
  retain(discussion);
  if (pendingExecution) { execution = await pendingExecution; pendingExecution = undefined; retain({ round: round - 1, phase: "execution", role: executor.label, model: executor.model, ok: execution.ok, text: compact(execution.output) }); if (!execution.ok) return { stage: "execution", state: "partial", transcript }; }
  const missingProposals = discussion.messages.filter((item) => !item.ok);
  if (proposals.every((item) => !item.ok)) return { stage: "discussion", state: "partial", transcript, missingProposals };
  const reviewRole = execution ? reviewer : synthesis;
  const review = await checkedRuns.run("r" + round + "-review", { agent: reviewRole.agent, label: "第" + round + "轮 · " + reviewRole.label, phase: "review", task: "只读交叉审查各角色讨论和先前实施结果。列出共识、分歧、缺陷与可验证证据；不要改文件。\\n任务：" + goal + "\\n讨论：" + JSON.stringify(discussion) + "\\n实施结果：" + compact(execution?.output) });
  previousReview = compact(review.output);
  retain({ round, phase: "review", role: reviewer.label, model: reviewer.model, ok: review.ok, text: previousReview });
  if (!review.ok) return { stage: "review", state: "partial", transcript };
  decision = await checkedRuns.run("r" + round + "-decision", { agent: decisionMaker.agent, label: "第" + round + "轮 · " + decisionMaker.label, phase: "decision", task: "只读决策：综合讨论和审查，选择本轮可实施范围、验收条件及下一轮讨论问题，禁止写文件。若有角色失败，明确披露缺失角色及原因，仅提出基于已获证据的部分结论，ready必须false；不要重复运行或要求实施。若已有充分证据满足交付条件，ready为true；否则false。只返回JSON：{\\"ready\\":false,\\"reason\\":\\"依据\\",\\"decision\\":\\"本轮决定与下一步\\"}，不要代码围栏。\\n任务：" + goal + "\\n完整讨论：" + JSON.stringify(discussion) + "\\n审查：" + previousReview + "\\n前轮决定：" + previousDecision });
  previousDecision = compact(decision.output);
  retain({ round, phase: "decision", role: decisionMaker.label, model: decisionMaker.model, ok: decision.ok, text: previousDecision });
  if (!decision.ok) return { stage: "decision", state: "partial", transcript };
  if (missingProposals.length) return { stage: "decision", state: "partial", taskAcceptance: "missing-proposals-not-accepted", rounds: round, transcript, decision: previousDecision, missingProposals };
  completedRounds = round;
  const verdict = decisionState(decision.output);
  accepted = verdict.ready;
  if (executor) {
    checkpoint.pendingExecution = { key: "r" + round + "-execution", spec: { agent: executor.agent, label: "第" + round + "轮 · " + executor.label, phase: "execution", task: "你是已明确授权的独立实施角色。仅实施本轮决定范围内的必要修改并运行本地验证；下一轮讨论可同时运行。不要提交、发布、删除或调用网络。\\n用户任务：" + goal + "\\n本轮决定：" + previousDecision + "\\n审查：" + previousReview } };
    publishCheckpoint();
    pendingExecution = checkedRuns.run(checkpoint.pendingExecution.key, checkpoint.pendingExecution.spec);
  }
  if (accepted && !executor) break;
  if (accepted && executor) {
    execution = await pendingExecution; pendingExecution = undefined;
    retain({ round, phase: "execution", role: executor.label, model: executor.model, ok: execution.ok, text: compact(execution.output) });
    if (!execution.ok) return { stage: "execution", state: "partial", transcript };
    const audit = await checkedRuns.run("r" + round + "-audit", { agent: reviewer.agent, label: "第" + round + "轮 · " + reviewer.label, phase: "audit", task: "只读审查最终实施结果，指出是否满足交付条件与实际证据。\\n任务：" + goal + "\\n决定：" + previousDecision + "\\n实施：" + compact(execution.output) });
    if (!audit.ok) return { stage: "audit", state: "partial", transcript };
    const finalVerdict = await checkedRuns.run("r" + round + "-acceptance", { agent: decisionMaker.agent, label: "第" + round + "轮 · " + decisionMaker.label, phase: "decision", task: "只读最终交付决策：根据实际实施与复审证据判断是否达到用户目标。只返回JSON：{\\"ready\\":false,\\"reason\\":\\"依据\\",\\"decision\\":\\"结论或剩余工作\\"}。\\n任务：" + goal + "\\n复审：" + compact(audit.output) + "\\n实施：" + compact(execution.output) });
    if (!finalVerdict.ok) return { stage: "acceptance", state: "partial", transcript };
    previousReview = compact(audit.output); previousDecision = compact(finalVerdict.output); accepted = decisionState(finalVerdict.output).ready;
    retain({ round, phase: "audit", role: reviewer.label, model: reviewer.model, ok: true, text: previousReview });
    retain({ round, phase: "decision", role: decisionMaker.label, model: decisionMaker.model, ok: true, text: previousDecision });
    if (accepted) break;
  }
  checkpoint.round = round + 1;
  checkpoint.previousDecision = previousDecision;
  checkpoint.previousReview = previousReview;
  checkpoint.execution = execution ?? null;
  const pendingKey = pendingExecution ? checkpoint.pendingExecution?.key : undefined;
  checkpoint.pendingExecution = pendingKey ? checkpoint.pendingExecution : null;
  checkpoint.completed = Object.fromEntries(Object.entries(checkpoint.completed).filter(([key]) => key === pendingKey));
  publishCheckpoint();
}
if (pendingExecution) {
  execution = await pendingExecution;
  retain({ round: completedRounds, phase: "execution", role: executor.label, model: executor.model, ok: execution.ok, text: compact(execution.output) });
  if (!execution.ok) return { stage: "execution", state: "partial", transcript };
  const audit = await checkedRuns.run("final-audit", { agent: reviewer.agent, label: "第${rounds}轮 · 实施复审", phase: "audit", task: "只读审查最终实施结果，检查项目文件与可用测试证据，明确未验证内容和遗留问题。禁止写文件和命令执行。只返回JSON：{\\"ready\\":false,\\"reason\\":\\"实际验收依据\\",\\"decision\\":\\"最终结论或剩余工作\\"}，不要代码围栏；只有实际实施和验证满足任务条件时ready为true。\\n任务：" + goal + "\\n决定：" + previousDecision + "\\n实施结果：" + compact(execution.output) });
  retain({ round: completedRounds, phase: "audit", role: reviewer.label, model: reviewer.model, ok: audit.ok, text: compact(audit.output) });
  if (!audit.ok) return { stage: "audit", state: "partial", transcript };
  previousDecision = compact(audit.output);
  accepted = decisionState(audit.output).ready;
}
const finalValue = ${strictJson} ? parseJson(previousDecision) : undefined;
return { stage: "workflow-returned", workflowOutcome: "final-child-succeeded", taskAcceptance: accepted ? "decision-model-ready" : "round-limit-not-accepted", rounds: completedRounds, transcript, decision: previousDecision, execution: compact(execution?.output), ...(${strictJson} ? { outputContract: { mode: "strict-json", status: "validated" }, final: { ok: true, output: previousDecision, value: finalValue } } : {}) };
`, checkpoint) };
}

export function requestMoaRpc(events, method, params, timeoutMs = 60000, requestId = globalThis.crypto?.randomUUID?.()) {
	if (!requestId) throw new Error("MoA RPC requires a request id generator.");
	const replyEvent = `subagents:rpc:v1:reply:${requestId}`;
	return new Promise((resolve) => {
		let settled = false;
		let unsubscribe = () => {};
		const timeout = setTimeout(() => {
			if (settled) return;
			settled = true;
			unsubscribe();
			resolve({ success: false, timedOut: true, error: { message: "pi-subagents RPC等待超时" } });
		}, timeoutMs);
		unsubscribe = events.on(replyEvent, (value) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			unsubscribe();
			if (value && typeof value === "object") resolve(value);
			else resolve({ success: false, error: { message: "RPC回复格式无效" } });
		});
		try {
			events.emit("subagents:rpc:v1:request", { version: 1, requestId, method, params });
		} catch (error) {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			unsubscribe();
			resolve({ success: false, error: { message: error instanceof Error ? error.message : String(error) } });
		}
	});
}

function literal(value) {
	return JSON.stringify(value);
}

function normalizeWorkflowAgents(agents) {
	if (Array.isArray(agents?.proposals)) return agents;
	if (agents && typeof agents === "object" && [agents.proposalA, agents.proposalB, agents.reviewer, agents.final].every((item) => typeof item === "string")) {
		return {
			proposals: [
				{ agent: agents.proposalA, label: "方案一" },
				{ agent: agents.proposalB, label: "方案二" },
			],
			reviewer: { agent: agents.reviewer, label: "交叉互审" },
			final: { agent: agents.final, label: "决策者 / 汇总" },
		};
	}
	return agents;
}

export function createMoaWorkflow({ task, agents: rawAgents, implement = false, strictJson = false, contextWindow = 32768, checkpoint }) {
	const agents = normalizeWorkflowAgents(rawAgents);
	if (typeof task !== "string" || !task.trim() || task.length > MOA_LIMITS.maxTaskChars) {
		throw new Error(`任务内容必须为 1 到 ${MOA_LIMITS.maxTaskChars} 个字符。`);
	}
	if (!agents || !Array.isArray(agents.proposals)
		|| agents.proposals.length < MOA_LIMITS.minProposalRoles
		|| agents.proposals.some((role) => typeof role?.agent !== "string" || !/^[a-z0-9-]{1,64}$/.test(role.agent) || typeof role.label !== "string" || !role.label.trim() || role.label.length > 40)
		|| FINAL_ROLES.some(({ key }) => typeof agents[key]?.agent !== "string" || !/^[a-z0-9-]{1,64}$/.test(agents[key].agent) || typeof agents[key]?.label !== "string" || !agents[key].label.trim() || agents[key].label.length > 40)
		|| (agents.synthesis !== undefined && (typeof agents.synthesis.agent !== "string" || !/^[a-z0-9-]{1,64}$/.test(agents.synthesis.agent) || typeof agents.synthesis.label !== "string" || !agents.synthesis.label.trim() || agents.synthesis.label.length > 48))) {
		throw new Error("MoA角色代理配置无效。");
	}
	const taskLiteral = literal(task.trim());
	const proposalRoles = agents.proposals.map(({ agent, label, model = "" }, index) => ({ key: `proposal-${index + 1}`, label, agent, model }));
	const proposalNames = proposalRoles.map(({ label }) => label);
	const proposalModels = proposalRoles.map(({ model }) => model);
const proposalText = `proposals.map((item, index) => "\\n" + proposalNames[index] + (proposalModels[index] ? " (" + proposalModels[index] + ")" : "") + (item.ok ? " [成功]" : " [失败；缺失角色意见，不能视为共识]") + "：\\n" + compact(item.output) + (item.ok ? "" : "\\n失败原因：" + String(item.error ?? "角色未提供有效结果"))).join("")`;
	const workflowScript = `
const goal = ${taskLiteral};
const compact = (value) => String(value ?? "");
const proposalRoles = ${literal(proposalRoles)};
const proposalNames = ${literal(proposalNames)};
const proposalModels = ${literal(proposalModels)};
const proposals = await checkedRuns.all(proposalRoles.map((role) => ({ ...role, task: "独立分析用户任务，提出可验证的方案，说明依据、步骤、风险和验证方法；只读检查项目，不修改文件或执行命令。任务：\\n" + goal })));
if (proposals.length !== proposalRoles.length || proposals.every((item) => !item.ok)) {
  return { stage: "proposal", state: "partial", proposals: proposals.map((item, index) => ({ role: proposalNames[index], model: proposalModels[index], ok: item.ok, output: compact(item.output), error: item.error })) };
}
const review = await checkedRuns.run("cross-review", {
  label: ${literal(agents.reviewer.label)},
  agent: ${literal((agents.synthesis ?? agents.reviewer).agent)},
  task: "只读比较所有独立角色的方案，逐一指出遗漏、错误假设、风险和可验证证据；然后汇总共识、分歧及待确认项。不要修改文件或执行命令。\\n用户任务：\\n" + goal + ${proposalText}
});
if (!review.ok) return { stage: "review", state: "partial", proposals: proposals.map((item) => compact(item.output)), review: { ok: false, error: review.error, output: compact(review.output) } };
const final = await checkedRuns.run("final", {
  label: ${literal(implement ? `${agents.final.label} / 执行` : agents.final.label)},
  agent: ${literal(agents.final.agent)},
  task: ${literal((implement
		? "先整合所有方案和互审结论，说明最终取舍，然后按用户任务实施。你是唯一有文件编辑和本地验证权限的阶段；仅在用户项目内做任务必需修改，可用Pi授予的bash工具运行相关本地验证，并如实区分流程完成与任务验收，不声称未运行的测试已通过。不要调用MCP/网络服务，不做提交、发布、删除等外部或破坏性操作；遇到高风险、不清楚或需外部权限的操作时停止并报告。"
		: "综合所有独立方案和互审结论，给出建议方案、取舍、风险与验证步骤。只读，不修改文件、不执行命令。") + (strictJson ? "\n最终输出必须为完整JSON，遵循用户要求的JSON结构。不要说明前后文或代码围栏。" : ""))}
    + "\\n用户任务：\\n" + goal + ${proposalText} + "\\n交叉互审：\\n" + compact(review.output) + "\\n如果有角色失败，必须明确缺失角色及真实原因；只给部分证据结论，不宣称完整共识或任务验收。"
});
const finalValue = ${strictJson} && final.ok ? (${parseStrictMoaJson.toString()})(final.output) : undefined;
return { stage: "workflow-returned", workflowOutcome: final.ok ? "final-child-succeeded" : "final-child-failed", ...(proposals.some((item) => !item.ok) ? { state: "partial", missingProposals: proposals.map((item, index) => ({ role: proposalNames[index], model: proposalModels[index], ok: item.ok, error: item.error })).filter((item) => !item.ok) } : {}), taskAcceptance: "not-verified-by-orchestration", ...(proposals.some((item) => !item.ok) ? { taskAcceptance: "missing-proposals-not-accepted" } : {}), roles: proposalRoles.map((role) => ({ name: role.label, model: role.model })), reviewer: { name: ${literal(agents.reviewer.label)}, model: ${literal(agents.reviewer.model ?? "")} }, decisionMaker: { name: ${literal(agents.final.label)}, model: ${literal(agents.final.model ?? "")} }, proposals: proposals.map((item) => compact(item.output)), review: compact(review.output), final: { ok: final.ok, output: compact(final.output), error: final.error, ...(${strictJson} && final.ok ? { value: finalValue } : {}) }, ...(${strictJson} ? { outputContract: { mode: "strict-json", status: final.ok ? "validated" : "not-produced" } } : {}) };
`;
	return {
		workflowScript: withMoaResultIntegrity(workflowScript, checkpoint),
		timeoutMs: MOA_LIMITS.timeoutMs,
		maxSubagentSpawnsPerRun: agents.proposals.length + 2,
		globalConcurrencyLimit: MOA_LIMITS.globalConcurrencyLimit,
		toolBudget: MOA_LIMITS.toolBudget,
		usageBudget: MOA_LIMITS.usageBudget,
	};
}

export function validatePreference(value, usableModels, options) {
	return validateRoleModels(value, usableModels, options);
}
