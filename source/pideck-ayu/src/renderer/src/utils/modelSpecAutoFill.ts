/**
 * 模型规格自动补全（与 dsh-web 添加模型语义对齐）。
 *
 * 优先级：listing 已有字段 > 当前 Pi/内置能力目录匹配 > 留空。
 * 只填空字段；手填 / 明确关掉的 reasoning=false 一律不覆盖。
 * 不再写入 128k/8k 猜的默认值。
 *
 * 未声明的推理、档位和输入模态留空；模型名和通用映射不能证明接口能力。
 */

import type { ThinkingLevelMap } from "../../../shared/types/modelSpecs";
import type { ModelSpec } from "../../../shared/types/modelSpecs";
import type { FetchedModel } from "../../../shared/types/fetchedModel";
import type { ModelItem, ModelsFile, ProviderCompat, ProviderConfig } from "../config/configTypes";
import { isLocalModelEndpoint } from "../../../shared/localModelProviders";

/**
 * 视觉/多模态模型 ID 名称识别；不用于自动写入输入能力。
 *
 * 只认独立 token（vision/vl/vlm/multimodal/4v），前后必须是边界字符，
 * 避免 "revision"、"visual"、"vlx" 这类子串误判；不含 "image"——它同时是
 * 图片生成模型的常见命名（gpt-image-*），输入能力并不相同。
 * 典型命中：deepseek-v4-flash-vision-exp、qwen2.5-vl、glm-4v。
 */
export const VISION_MODEL_ID_PATTERN = /(^|[^a-z0-9])(vision|vl|vlm|multimodal|4v)($|[^a-z0-9])/i;

export function isVisionModelId(modelId: string): boolean {
	return VISION_MODEL_ID_PATTERN.test(modelId);
}

/**
 * DeepSeek 系后端启发式：provider 名 / baseUrl / 任一模型 ID 命中 deepseek 即视为直连或中转 DeepSeek。
 *
 * 为什么不能只靠 pi 自己判：pi 的 detectCompat 只认 `provider === "deepseek"` 或
 * baseUrl 含 "deepseek.com"，经中转站（88api/b.ai/tokendance/tokenrhythm 等自定义域名）
 * 访问时判不出来，requiresReasoningContentOnAssistantMessages 误落为 false，
 * 凡是「带 tool_calls 但本轮没有思考内容」的历史回合都会被上游 400 拒掉。
 */
export function looksDeepSeekBacked(provider: ProviderConfig, providerName?: string): boolean {
	if (isLocalModelEndpoint(provider.baseUrl)) return false;
	if (providerName && /deepseek/i.test(providerName)) return true;
	if (typeof provider.baseUrl === "string" && /deepseek/i.test(provider.baseUrl)) return true;
	return (provider.models ?? []).some((model) => typeof model.id === "string" && /deepseek/i.test(model.id));
}

/** Only verified official Chat endpoints qualify; model names and relay URLs are not protocol evidence. */
export function isOfficialMiMoChatEndpoint(provider: Pick<ProviderConfig, "api" | "baseUrl">): boolean {
	if (provider.api !== "openai-completions" && provider.api !== "openai-chat-completions") return false;
	try {
		const url = new URL(provider.baseUrl ?? "");
		const official = ["api.xiaomimimo.com", "token-plan-cn.xiaomimimo.com", "token-plan-sgp.xiaomimimo.com", "token-plan-ams.xiaomimimo.com"];
		return url.protocol === "https:" && official.includes(url.hostname) && /^\/v1\/?$/.test(url.pathname) && !url.username && !url.password && !url.port && !url.search && !url.hash;
	} catch {
		return false;
	}
}

/**
 * 保存时的 provider compat 归一化。
 *
 * supportsReasoningEffort 不从模型档位映射推导：模型支持某档位不代表当前
 * 接口接受 reasoning_effort 参数。显式 true/false 均保留，缺省交给 Pi 协议默认值。
 *
 * requiresReasoningContentOnAssistantMessages 联动：仅当该键缺省（用户未表态）且
 * provider 是官方 MiMo Chat 或看着是 DeepSeek 系后端时写 true。显式 true/false
 * 一律尊重——false 是用户「我知道不需要」的表态，不能被自动判定反复打开。
 *
 * supportsStrictMode **刻意不做任何推导**：它只在用户显式表态时存在，未表态就不写。
 * 理由见 configTypes.ProviderCompat.supportsStrictMode——真实默认值随协议不同
 * （openai-completions 默认开、responses 系默认关），PiDeck 若替他猜一个布尔写盘，
 * 就会把 pi 的协议判定固化成配置，反而改变线上行为。函数用「原 compat 打底」的写法，
 * 所以手写在 models.json 里的 supportsStrictMode 会被原样保留、不会被保存流程抹掉。
 *
 * providerName 不传时只按 baseUrl/模型 ID 判定（旧调用点的兼容路径）。
 */
export function deriveProviderCompat(provider: ProviderConfig, providerName?: string): ProviderCompat {
	if (isLocalModelEndpoint(provider.baseUrl)) return { ...(provider.compat ?? {}) };
	const compat: ProviderCompat = { ...(provider.compat ?? {}) };
	if (compat.supportsDeveloperRole !== true) compat.supportsDeveloperRole = false;
	const mimoChat = isOfficialMiMoChatEndpoint(provider);
	if (compat.requiresReasoningContentOnAssistantMessages === undefined && (mimoChat || looksDeepSeekBacked(provider, providerName))) {
		compat.requiresReasoningContentOnAssistantMessages = true;
	}
	// Official MiMo Chat uses thinking: {type: enabled/disabled}; Pi's deepseek format
	// emits this payload, including off. Never replace an explicit saved format.
	if (compat.thinkingFormat === undefined && mimoChat) compat.thinkingFormat = "deepseek";
	return compat;
}

function hasMatchingApi(spec: ModelSpec | null | undefined, api: string | undefined): boolean {
	const normalize = (value: string | undefined) => (value === "openai-chat-completions" ? "openai-completions" : value === "anthropic" ? "anthropic-messages" : value);
	return !!spec?.api && !!api && normalize(spec.api) === normalize(api);
}

/** 单模型补全 patch：返回 [字段, 值] 列表，无可补字段时为空数组。api 是逐模型覆盖后的有效协议。 */
export function computeModelSpecPatches(model: ModelItem, spec: ModelSpec | null | undefined, baseUrl?: string, api?: string): Array<[string, unknown]> {
	// Local servers may load quantized variants with a smaller configured context. A cloud
	// catalog match or model name is not a declaration of the running local model's abilities.
	if (isLocalModelEndpoint(baseUrl)) return [];
	const updates: Array<[string, unknown]> = [];
	if (spec) {
		if (model.contextWindow == null && spec.contextWindow != null) {
			updates.push(["contextWindow", spec.contextWindow]);
		}
		if (model.maxTokens == null && spec.maxTokens != null) {
			updates.push(["maxTokens", spec.maxTokens]);
		}
	}
	// input（输入模态）：只使用目录明确声明，不从模型名推测接口能力。
	// 已有 input（含手填）一律不动——覆盖由「重置为自适应」负责。
	if (model.input == null) {
		if (spec?.input && spec.input.length > 0) {
			updates.push(["input", [...spec.input]]);
		} else if (spec?.images === true) {
			// 兼容尚未返回完整 input 的旧目录。
			updates.push(["input", ["text", "image"]]);
		}
	}
	// reasoning / thinkingLevelMap 是一组：目录明确给出时同时填空，用户明确关掉的 false
	// 或手写映射始终优先，避免代理特有 wire 值被目录覆盖。
	// reasoning:true 只声明基础思考能力，不能据此开放 xhigh/max。
	const specReasoning = spec?.reasoning;
	if (model.reasoning === undefined && specReasoning !== undefined) {
		updates.push(["reasoning", specReasoning]);
	}
	const reasoningIsOff = model.reasoning === false || specReasoning === false;
	if (model.thinkingLevelMap == null && !reasoningIsOff && spec?.thinkingLevelMap && hasMatchingApi(spec, api)) {
		updates.push(["thinkingLevelMap", { ...spec.thinkingLevelMap }]);
	}
	return updates;
}

export function applyModelPatches(model: ModelItem, updates: Array<[string, unknown]>): ModelItem {
	if (updates.length === 0) return model;
	const next: ModelItem = { ...model };
	for (const [field, value] of updates) next[field] = value;
	return next;
}

export type ModelSpecLookup = (providerName: string, modelId: string, modelName?: string, baseUrl?: string) => Promise<ModelSpec | null>;

export function lookupModelSpecForProvider(baseUrl: string | undefined, lookup: () => Promise<ModelSpec | null>): Promise<ModelSpec | null> {
	return isLocalModelEndpoint(baseUrl) ? Promise.resolve(null) : lookup();
}

/**
 * 批量补全整个 ModelsFile：空字段才填，未命中时不猜能力或容量。
 * 不修改入参。
 */
export async function collectModelSpecPatches(models: ModelsFile, lookup: ModelSpecLookup): Promise<{ providers: Record<string, ProviderConfig>; filledCount: number }> {
	// 先浅拷贝全部 provider，避免只遍历到「有模型行」的供应商时把空列表冲掉
	const providers: Record<string, ProviderConfig> = {};
	for (const [providerName, provider] of Object.entries(models.providers)) {
		providers[providerName] = { ...provider, models: [...provider.models] };
	}
	let filledCount = 0;
	const entries = Object.entries(models.providers).flatMap(([providerName, provider]) => provider.models.map((model, index) => ({ providerName, provider, model, index })));
	const results = await Promise.all(entries.map(({ providerName, provider, model }) => (model.id ? lookupModelSpecForProvider(provider.baseUrl, () => lookup(providerName, model.id, model.name, provider.baseUrl)).catch(() => null) : Promise.resolve(null))));
	for (let i = 0; i < entries.length; i++) {
		const { providerName, provider, model, index } = entries[i];
		if (!model.id) continue;
		const updates = computeModelSpecPatches(model, results[i], provider.baseUrl, typeof model.api === "string" ? model.api : provider.api);
		if (updates.length === 0) continue;
		filledCount++;
		providers[providerName].models[index] = applyModelPatches(model, updates);
	}
	return { providers, filledCount };
}

// ── 自适应模板（endpoint 实报 + bundled catalog 合并；重置语义） ──────

/**
 * 自适应模板：对单个模型行建议的能力值。
 * endpoint `/models` 实报字段优先，bundled pi-ai catalog 模板补空。
 * 字段缺省 = 不写入、不落盘（让 Pi 按其默认行为处理）。
 */
export type AdaptiveModelTemplate = {
	contextWindow?: number;
	maxTokens?: number;
	input?: string[];
	reasoning?: boolean;
	thinkingLevelMap?: ThinkingLevelMap;
	/** bundled catalog 匹配到的标准模型 id（未命中则无）。 */
	matchedId?: string;
};

/**
 * 合并 endpoint listing 与 bundled catalog 模板。
 * 优先级：endpoint 实报字段 > catalog 模板 > 空。
 * 用户当前模型行已填的值不参与合并——它属于「当前有效配置」，由 applyAdaptiveTemplateReset 决定取舍。
 * 保留 modelId 参数供现有调用点使用；模型名不参与能力推导。
 */
export function mergeAdaptiveModelTemplate(listing: FetchedModel | undefined, spec: ModelSpec | null | undefined, _modelId?: string, baseUrl?: string, api?: string): AdaptiveModelTemplate {
	const template: AdaptiveModelTemplate = {};
	// endpoint 实报优先
	if (listing?.contextWindow != null) template.contextWindow = listing.contextWindow;
	if (listing?.maxTokens != null) template.maxTokens = listing.maxTokens;
	if (listing?.reasoning !== undefined) template.reasoning = listing.reasoning;
	if (listing?.input && listing.input.length > 0) template.input = [...listing.input];
	if (listing?.thinkingLevelMap) template.thinkingLevelMap = { ...listing.thinkingLevelMap };
	if (isLocalModelEndpoint(baseUrl)) return template;
	// bundled catalog 补空
	if (template.contextWindow === undefined && spec?.contextWindow != null) {
		template.contextWindow = spec.contextWindow;
	}
	if (template.maxTokens === undefined && spec?.maxTokens != null) {
		template.maxTokens = spec.maxTokens;
	}
	if (template.reasoning === undefined && spec?.reasoning !== undefined) {
		template.reasoning = spec.reasoning;
	}
	if (!template.input && spec?.input && spec.input.length > 0) {
		template.input = [...spec.input];
	} else if (!template.input && spec?.images === true) {
		// 兼容尚未返回完整 input 的旧目录。
		template.input = ["text", "image"];
	}
	if (!template.thinkingLevelMap && template.reasoning !== false && spec?.thinkingLevelMap && hasMatchingApi(spec, api)) {
		template.thinkingLevelMap = { ...spec.thinkingLevelMap };
	}
	if (spec?.matchedId) template.matchedId = spec.matchedId;
	return template;
}

/**
 * 重置为自适应：只覆盖模板有值的字段。
 * - 容量字段（contextWindow / maxTokens / input）：模板未提供（未匹配到目录、
 *   endpoint 未实报）时保留用户当前值——旧实现先清空再写，未匹配时会把用户手填的
 *   1000000 一并删掉，落盘为空后 Pi 按 128k 回退，等于静默降级；
 * - reasoning / thinkingLevelMap：只重置模板已声明字段；未声明时保留手填。
 *   reasoning:false 且无映射时清空旧映射，避免遗留不适用的档位配置。
 */
export function applyAdaptiveTemplateReset(model: ModelItem, template: AdaptiveModelTemplate, _baseUrl?: string): ModelItem {
	const next: ModelItem = { ...model };
	if (template.contextWindow != null) next.contextWindow = template.contextWindow;
	if (template.maxTokens != null) next.maxTokens = template.maxTokens;
	if (template.input && template.input.length > 0) next.input = [...template.input];
	if (template.reasoning !== undefined) next.reasoning = template.reasoning;
	if (template.thinkingLevelMap) next.thinkingLevelMap = { ...template.thinkingLevelMap };
	else if (template.reasoning === false) delete next.thinkingLevelMap;
	return next;
}

/** Metadata refresh fills only absent fields; explicit values and custom wire mappings remain authoritative. */
export function applyAdaptiveTemplateFill(model: ModelItem, template: AdaptiveModelTemplate): ModelItem {
	const next = { ...model };
	if (model.contextWindow == null && template.contextWindow != null) next.contextWindow = template.contextWindow;
	if (model.maxTokens == null && template.maxTokens != null) next.maxTokens = template.maxTokens;
	if (model.input == null && template.input?.length) next.input = [...template.input];
	if (model.reasoning === undefined && template.reasoning !== undefined) next.reasoning = template.reasoning;
	if (model.thinkingLevelMap == null && next.reasoning !== false && template.thinkingLevelMap) next.thinkingLevelMap = { ...template.thinkingLevelMap };
	return next;
}
