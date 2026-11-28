/**
 * 解析 provider `/models` 响应（与 dsh-web llm-pi-ai/discovery.readListing 对齐）。
 *
 * 容量只在端点真正给出时保留：context_window / context_length（Gemini 的
 * inputTokenLimit、Kimi unified limit.context 也算 listing 已返回）；max_output_tokens / max_tokens /
 * outputTokenLimit。缺字段不猜默认值——后续由 pi-ai 目录补，再缺就空着。
 *
 * 推理能力声明（reasoning / input / thinkingLevelMap）同样只在端点实报时保留：
 * 自家 pi-ai 等网关会在 /models 直接下发这些字段，自适应模板以端点实报优先。
 */

import type { FetchedModel } from "../../shared/types/fetchedModel";
// 排序键收敛到 shared：/models 结果、配置页保存、模型下拉列表用同一套顺序。
import { sortModelRows } from "../../shared/modelOrder";
import { positiveInt } from "../pi/piAiBuiltinCatalog";
import { parseThinkingLevelMap } from "../pi/modelCapabilityMatch";
import type { ThinkingLevelMap } from "../../shared/types/modelSpecs";

function record(value: unknown): Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

function supported(value: unknown): boolean | undefined {
	const flag = record(value).supported;
	return typeof flag === "boolean" ? flag : undefined;
}

/** Anthropic declares per-level effort support; missing fields are not a declaration. */
function effortMap(value: unknown, thinking: unknown): ThinkingLevelMap | undefined {
	const effort = record(value);
	if (effort.supported !== true) return undefined;
	const map: ThinkingLevelMap = { minimal: null, low: null, medium: null, high: null, xhigh: null, max: null };
	const off = supported(record(thinking).disabled);
	if (off !== undefined) map.off = off ? "off" : null;
	let declared = false;
	for (const level of ["low", "medium", "high", "xhigh", "max"] as const) {
		const available = supported(effort[level]);
		if (available !== undefined) {
			declared = true;
			map[level] = available ? level : null;
		}
	}
	return declared ? map : undefined;
}

/** A declared list is exhaustive; missing levels must not reappear through Pi's defaults. */
function listedEfforts(value: unknown): ThinkingLevelMap | undefined {
	if (!Array.isArray(value) || !value.length) return undefined;
	const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
	if (!value.every((item) => typeof item === "string" && levels.some((level) => level === item))) return undefined;
	return Object.fromEntries(levels.map((level) => [level, value.includes(level) ? level : null]));
}

/** Kimi separates the thinking toggle from adjustable efforts; Pi's native off path needs no wire value. */
function unifiedEffortMap(value: unknown): ThinkingLevelMap | undefined {
	const reasoning = record(value);
	if (reasoning.type !== "only" && reasoning.type !== "both") return undefined;
	const map = listedEfforts(record(reasoning.effort).valid);
	if (reasoning.type === "only") return { ...map, off: null };
	if (map) delete map.off;
	return map;
}

function nonEmptyString(...candidates: readonly unknown[]): string | undefined {
	for (const candidate of candidates) {
		if (typeof candidate === "string" && candidate.length > 0) return candidate;
	}
	return undefined;
}

/** 多个候选里取第一个正整数容量（dsh discovery.capacity） */
function capacity(...candidates: readonly unknown[]): number | undefined {
	for (const candidate of candidates) {
		const value = positiveInt(candidate);
		if (value != null) return value;
	}
	return undefined;
}

/**
 * @param body 端点 JSON
 * @param apiType 已规范化的 api（如 google-generative-ai）；用于剥 Gemini `models/` 前缀
 */

/** 保留端点声明的完整输入模态（text/image），其余值一律丢弃 */
function declaredInput(value: unknown): Array<"text" | "image"> | undefined {
	if (!Array.isArray(value)) return undefined;
	const input = [...new Set(value.filter((item): item is "text" | "image" => item === "text" || item === "image"))];
	return input.length > 0 ? input : undefined;
}
export function parseProviderModelsResponse(body: unknown, apiType?: string): FetchedModel[] {
	const bodyRecord = record(body);
	const rawData = Array.isArray(bodyRecord.data) ? bodyRecord.data : Array.isArray(body) ? body : Array.isArray(bodyRecord.models) ? bodyRecord.models : [];

	const models: FetchedModel[] = [];
	const seen = new Set<string>();
	for (const raw of rawData) {
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
		const model = raw as Record<string, unknown>;
		// id 是字符串就用它（空串跳过，不回落到 name）；无 id 才用 name（Gemini `models/xxx`）
		const rawId = typeof model.id === "string" ? model.id : typeof model.name === "string" ? model.name : "";
		if (!rawId) continue;
		const id = apiType === "google-generative-ai" ? rawId.replace(/^models\//, "") : rawId;
		if (!id || id.length > 256 || /[\x00-\x1f\x7f]/.test(id) || seen.has(id)) continue;
		seen.add(id);
		const name = nonEmptyString(model.displayName, model.display_name, typeof model.name === "string" ? model.name.replace(/^models\//, "") : undefined);
		const topProvider = record(model.top_provider);
		const capabilities = record(model.capabilities);
		const contextWindow = capacity(model.context_window, model.context_length, model.inputTokenLimit, model.contextWindow, model.max_input_tokens, topProvider.context_length, record(model.limit).context);
		const maxTokens = capacity(model.max_output_tokens, model.max_tokens, model.outputTokenLimit, model.maxTokens, topProvider.max_completion_tokens);
		// 自家 pi-ai / 网关可在 /models 实报推理与思考档位声明（camelCase，与 FetchedModel 对齐）。
		// 端点实报优先级高于 bundled catalog 模板（mergeAdaptiveModelTemplate 中体现），
		// 这里必须完整保留，不能只留容量字段。
		const reasoningParameter = Array.isArray(model.supported_parameters) && model.supported_parameters.some((parameter) => parameter === "reasoning" || parameter === "reasoning_effort");
		const reasoningEnabled = record(model.reasoning).enabled;
		// Unified Kimi metadata is a fallback for explicit legacy declarations. Missing
		// or future types stay unknown; unlike Kimi's dedicated reader this parser
		// serves arbitrary gateways, so absence cannot mean "thinking disabled".
		const reasoningType = record(model.reasoning).type;
		const unifiedReasoning = reasoningType === "only" || reasoningType === "both" ? true : reasoningType === "none" ? false : undefined;
		const declaredReasoning = typeof model.reasoning === "boolean" ? model.reasoning : typeof reasoningEnabled === "boolean" ? reasoningEnabled : (supported(capabilities.thinking) ?? (reasoningParameter ? true : undefined) ?? unifiedReasoning);
		const imageInput = supported(capabilities.image_input);
		const input = declaredInput(model.input) ?? declaredInput(record(model.architecture).input_modalities) ?? (imageInput === undefined ? undefined : imageInput ? ["text", "image"] : ["text"]) ?? declaredInput(record(model.modalities).input);
		// Only an explicit valid list can select effort labels. Its default is not
		// another supported level and must not change the user's conversation setting.
		const unifiedEfforts = unifiedEffortMap(model.reasoning);
		const thinkingLevelMap = parseThinkingLevelMap(model.thinkingLevelMap) ?? listedEfforts(model.supported_reasoning_efforts ?? model.reasoning_efforts ?? record(model.reasoning).variants) ?? effortMap(capabilities.effort, record(capabilities.thinking).types) ?? unifiedEfforts;
		const reasoning = declaredReasoning ?? (thinkingLevelMap && Object.entries(thinkingLevelMap).some(([level, wire]) => level !== "off" && typeof wire === "string") ? true : undefined);
		models.push({
			id,
			...(name ? { name } : {}),
			...(contextWindow != null ? { contextWindow } : {}),
			...(maxTokens != null ? { maxTokens } : {}),
			...(reasoning !== undefined ? { reasoning } : {}),
			...(input ? { input } : {}),
			...(thinkingLevelMap ? { thinkingLevelMap } : {}),
		});
	}
	// 按展示名正序排列（排序键收敛到 shared/modelOrder，与下拉列表/配置页一致），
	// 避免下拉列表与保存后的顺序随 API 返回乱序。
	return sortModelRows(models);
}
