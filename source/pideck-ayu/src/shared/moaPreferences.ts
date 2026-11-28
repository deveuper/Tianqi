import type { MoaPreferences, MoaRolePreference } from "./types/moa";

export function defaultMoaPreferences(): MoaPreferences {
	return {
		proposals: [
			{ name: "方案一", model: "" },
			{ name: "方案二", model: "" },
			{ name: "方案三", model: "" },
		],
		reviewer: { name: "交叉互审", model: "" },
		final: { name: "汇总 / 决策者", model: "" },
	};
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function role(value: unknown, fallbackName: string, allowUnconfigured: boolean): MoaRolePreference | undefined {
	const entry = isRecord(value) ? value : undefined;
	const name = typeof entry?.name === "string" ? entry.name.trim() : fallbackName;
	const model = typeof entry?.model === "string" ? entry.model.trim() : typeof value === "string" ? value.trim() : "";
	const separator = model.indexOf("/");
	if (!name || name.length > 40 || model.length > 300 || ((!allowUnconfigured || model) && (separator < 1 || separator === model.length - 1))) return undefined;
	if ([...name, ...model].some((character) => character < " ")) return undefined;
	const prompt = typeof entry?.prompt === "string" ? entry.prompt.trim() : undefined;
	if (prompt !== undefined && (prompt.length > 8000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(prompt))) return undefined;
	const thinking = entry?.thinking;
	if (thinking !== undefined && (typeof thinking !== "string" || !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(thinking))) return undefined;
	return { name, model, ...(prompt ? { prompt } : {}), ...(thinking !== undefined ? { thinking: thinking as MoaRolePreference["thinking"] } : {}) };
}

export function normalizeMoaPreferences(value: unknown, options: { allowUnconfigured?: boolean; requireExecutor?: boolean } = {}): { ok: true; preferences: MoaPreferences } | { ok: false; error: string } {
	const allowUnconfigured = options.allowUnconfigured === true;
	if (!isRecord(value)) return { ok: false, error: "MoA 配置格式无效。" };
	const input = value;
	const rawProposals = Array.isArray(input.proposals) ? input.proposals : [input.proposalA, input.proposalB].map((model, index) => ({ name: `方案${index + 1}`, model }));
	if (rawProposals.length < 2) return { ok: false, error: "提案角色至少需要 2 个。" };
	const proposals: MoaRolePreference[] = [];
	for (const [index, item] of rawProposals.entries()) {
		const proposal = role(item, `方案 ${index + 1}`, allowUnconfigured);
		if (!proposal) return { ok: false, error: "每个角色都需要填写名称和 provider/model 模型 ID。" };
		proposals.push(proposal);
	}
	const reviewer = role(input.reviewer, typeof input.reviewerName === "string" ? input.reviewerName.trim() : "交叉互审", allowUnconfigured);
	const final = role(input.final, typeof input.finalName === "string" ? input.finalName.trim() : "汇总 / 决策者", allowUnconfigured);
	if (!reviewer || !final) return { ok: false, error: "每个角色都需要填写名称和 provider/model 模型 ID。" };
	const executor = input.executor === undefined ? undefined : role(input.executor, "实施 Agent", allowUnconfigured || options.requireExecutor !== true);
	if (input.executor !== undefined && !executor) return { ok: false, error: "实施角色需要填写名称和 provider/model 模型 ID。" };
	if (options.requireExecutor && !executor?.model) return { ok: false, error: "实施模式需要先选择独立实施角色和模型。" };
	if (input.rounds !== undefined && (!Number.isSafeInteger(input.rounds) || (Number(input.rounds) !== -1 && Number(input.rounds) < 1))) return { ok: false, error: "讨论轮数必须为正整数或 -1（不限轮次）。" };
	if (input.forceRounds !== undefined && typeof input.forceRounds !== "boolean") return { ok: false, error: "强制轮次停止设置无效。" };
	for (const key of ["timeoutMinutes", "tokenBudget"] as const) if (input[key] !== undefined && (!Number.isSafeInteger(input[key]) || Number(input[key]) < 0 || Number(input[key]) > (key === "timeoutMinutes" ? 1440 : 100_000_000))) return { ok: false, error: "时间或 token 预算无效；0 表示不设置此项上限。" };
	const normalized: MoaPreferences = { proposals, reviewer, final, ...(executor ? { executor } : {}), ...(input.rounds !== undefined ? { rounds: Number(input.rounds) } : {}), ...(input.forceRounds !== undefined ? { forceRounds: input.forceRounds } : {}), ...(input.timeoutMinutes !== undefined ? { timeoutMinutes: Number(input.timeoutMinutes) } : {}), ...(input.tokenBudget !== undefined ? { tokenBudget: Number(input.tokenBudget) } : {}) };
	const names = [...normalized.proposals, reviewer, final, ...(executor ? [executor] : [])].map(({ name }) => name.toLocaleLowerCase());
	if (new Set(names).size !== names.length) return { ok: false, error: "角色名称不能重复。" };
	if (!allowUnconfigured && new Set(normalized.proposals.map(({ model }) => model)).size < 2) return { ok: false, error: "至少两个提案角色需要使用不同模型。" };
	return { ok: true, preferences: normalized };
}
