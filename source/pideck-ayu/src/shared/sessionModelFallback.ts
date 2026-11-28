import type { SessionModelPreference } from "./types/session";

export type SessionModelFallback = {
	enabled: boolean;
	models: SessionModelPreference[];
};

/** Validate the user-owned chain without filling in models or credentials. */
export function normalizeSessionModelFallback(value: unknown): SessionModelFallback {
	if (!value || typeof value !== "object" || !("enabled" in value) || !("models" in value) || typeof value.enabled !== "boolean" || !Array.isArray(value.models) || value.models.length > 8) throw new Error("备用模型配置无效（最多 8 个）");
	const models: SessionModelPreference[] = [];
	const seen = new Set<string>();
	for (const model of value.models) {
		if (!model || typeof model !== "object" || typeof model.provider !== "string" || typeof model.modelId !== "string" || !model.provider.trim() || !model.modelId.trim()) throw new Error("备用模型必须指定供应商和模型");
		const provider = model.provider.trim();
		const modelId = model.modelId.trim();
		if ([model.provider, model.modelId, model.modelName ?? ""].some((field) => typeof field !== "string" || field.length > 200 || /[\x00-\x1f\x7f]/.test(field))) throw new Error("备用模型标识过长或包含控制字符");
		const key = JSON.stringify([provider, modelId]);
		if (seen.has(key)) continue;
		seen.add(key);
		models.push({ provider, modelId, ...(typeof model.modelName === "string" && model.modelName.trim() ? { modelName: model.modelName.trim() } : {}) });
	}
	return { enabled: value.enabled, models };
}

/** Only provider availability failures are eligible; tool/context/abort failures stay manual. */
export function classifyModelFallbackError(value: unknown): string | undefined {
	const describe = (error: unknown): string => {
		if (typeof error === "string") return error;
		if (!error || typeof error !== "object") return "";
		const fields = ["status" in error ? error.status : undefined, "statusCode" in error ? error.statusCode : undefined, "code" in error ? error.code : undefined, "message" in error ? error.message : undefined, "name" in error ? error.name : undefined];
		return fields.filter((field) => typeof field === "string" || typeof field === "number").join(" ");
	};
	const error = `${describe(value)} ${value && typeof value === "object" && "error" in value ? describe(value.error) : ""}`;
	if (/abort|cancel|context.{0,20}(length|window)|maximum.{0,10}token|tool.{0,20}(fail|error)/i.test(error)) return undefined;
	// Some providers preserve only the CN account-cap message in Pi's final error.
	// Require an exhausted cap; transient request/concurrency caps are not quota.
	const reachedUsageCap = /(?:已(?:经)?(?:达到|达)|超过|超出).{0,30}(?:使用|用量).{0,20}上限|(?:使用|用量).{0,20}(?:已(?:经)?(?:达到|达)|超过|超出).{0,10}上限/.test(error);
	const transientCap = /(?:每秒|每分钟|每小时|并发|速率|频率).{0,30}上限/.test(error);
	if ((reachedUsageCap && !transientCap) || /\b402\b|\b(?:insufficient_quota|quota(?:_exceeded)?|credits?|balance|payment required)\b|配额|余额/i.test(error)) return "配额或余额不足";
	if (/\b429\b|rate.?limit|too many requests|限流/i.test(error)) return "请求限流";
	if (/\b(401|403)\b|authentication|unauthorized|invalid.{0,10}api.?key/i.test(error)) return "供应商认证失败";
	if (/\b(500|502|503|504)\b|overloaded|unavailable|ECONNREFUSED|ECONNRESET|fetch failed|network|timed? ?out|timeout/i.test(error)) return "模型服务暂不可用";
	return undefined;
}
