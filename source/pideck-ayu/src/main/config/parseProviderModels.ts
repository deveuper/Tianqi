/**
 * 解析 provider `/models` 响应（与 dsh-web llm-pi-ai/discovery.readListing 对齐）。
 *
 * 只保留供应商实际声明的容量。先处理同一限制的不同字段名，再由目录补空。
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

/** Magpie lists either effort records or names. Keep aliases for routing groups intact. */
function gatewayEfforts(model: Record<string, unknown>): ThinkingLevelMap | undefined {
	const data = model.supported_reasoning_levels;
	const efforts = Array.isArray(data) ? data.map((entry) => typeof entry === "string" ? entry : record(entry).effort) : undefined;
	return listedEfforts(efforts) ?? listedEfforts(model.reasoning_levels);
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

// 逐个过滤，避免第一个字段里的非法哨兵值遮住后面的有效值。
function capacity(candidates: readonly unknown[], ceiling = Number.MAX_SAFE_INTEGER): number | undefined {
	for (const candidate of candidates) {
		const value = positiveInt(candidate);
		if (value !== undefined && value <= ceiling) return value;
	}
	return undefined;
}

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
		// Gemini 等端点可以分别声明输入和输出上限，只有明确的总窗口才限制输出。
		const totalWindow = capacity([model.context_window, model.context_length, model.contextWindow, topProvider.context_length, record(model.limit).context]);
		const contextWindow = totalWindow ?? capacity([model.inputTokenLimit, model.input_token_limit, model.max_input_tokens]);
		const maxTokens = capacity([model.max_output_tokens, model.maxOutputTokens, model.max_completion_tokens, model.maxCompletionTokens, model.outputTokenLimit, model.output_token_limit, model.max_tokens, model.maxTokens, topProvider.max_completion_tokens], totalWindow);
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
		const input = declaredInput(model.input) ?? declaredInput(record(model.architecture).input_modalities) ?? (imageInput === undefined ? undefined : imageInput ? ["text", "image"] : ["text"]) ?? declaredInput(record(model.modalities).input) ?? declaredInput(model.modalities);
		// Only an explicit valid list can select effort labels. Its default is not
		// another supported level and must not change the user's conversation setting.
		const unifiedEfforts = unifiedEffortMap(model.reasoning);
		const thinkingLevelMap = parseThinkingLevelMap(model.thinkingLevelMap) ?? listedEfforts(model.supported_reasoning_efforts ?? model.reasoning_efforts ?? record(model.reasoning).variants) ?? gatewayEfforts(model) ?? effortMap(capabilities.effort, record(capabilities.thinking).types) ?? unifiedEfforts;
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
