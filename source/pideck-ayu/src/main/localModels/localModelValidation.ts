import { isAbsolute } from "node:path";
import type { LocalModelParameters, LocalModelProfile } from "../../shared/types/localModels";

export function record(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
export function text(value: unknown, label: string, max = 4096): string {
	if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value)) throw new Error(`无效的${label}`);
	return value.trim();
}
export function profileId(value: unknown): string {
	const id = text(value, "配置 ID", 100);
	if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("无效的配置 ID");
	return id;
}
export function absolutePath(value: unknown, label: string): string {
	const path = text(value, label);
	if (!isAbsolute(path) || /^\\\\/.test(path)) throw new Error(`${label}必须是本地绝对路径`);
	return path;
}
export function loopbackUrl(value: unknown): string {
	const url = new URL(text(value, "本地地址"));
	if (url.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) throw new Error("地址仅支持 http://127.0.0.1 或 http://[::1] 环回服务");
	return url.toString().replace(/\/$/, "");
}
const numericRanges: Record<string, [number, number, boolean?]> = {
	contextSize: [128, 1048576, true],
	gpuLayers: [-1, 9999, true],
	threads: [1, 1024, true],
	batchSize: [1, 32768, true],
	parallel: [1, 256, true],
	temperature: [0, 5],
	topP: [0, 1],
	topK: [0, 10000, true],
	minP: [0, 1],
	repeatPenalty: [0, 10],
	seed: [-1, 4294967295, true],
	reasoningBudget: [-1, 1048576, true],
};
export function validateParameters(value: unknown): LocalModelParameters {
	if (!record(value)) throw new Error("无效的运行参数");
	const result: Record<string, unknown> = {};
	for (const [key, item] of Object.entries(value)) {
		if (item === undefined || item === "") continue;
		const range = numericRanges[key];
		if (range) {
			if (typeof item !== "number" || !Number.isFinite(item) || item < range[0] || item > range[1] || (range[2] && !Number.isInteger(item))) throw new Error(`无效参数 ${key}`);
			result[key] = item;
		} else if (key === "draftModelPath") result[key] = absolutePath(item, "草稿模型路径");
		else {
			const choices: Record<string, string[]> = { flashAttention: ["on", "off", "auto"], cacheTypeK: ["f16", "q8_0", "q4_0"], cacheTypeV: ["f16", "q8_0", "q4_0"], specType: ["none", "ngram-simple", "draft", "mtp"] };
			if (!choices[key]?.includes(item as string)) throw new Error(`不支持的参数 ${key}`);
			result[key] = item;
		}
	}
	return result as LocalModelParameters;
}
export function validateProfile(value: unknown): LocalModelProfile {
	if (!record(value)) throw new Error("无效的本地模型配置");
	const engine = value.engine;
	if (!["llamacpp", "ollama", "lmstudio", "openai"].includes(engine as string)) throw new Error("不支持的运行引擎");
	if (typeof value.port !== "number" || !Number.isInteger(value.port) || value.port < 1024 || value.port > 65535) throw new Error("端口应在 1024 至 65535 之间");
	const profile: LocalModelProfile = { id: profileId(value.id), name: text(value.name, "名称", 160), engine: engine as LocalModelProfile["engine"], port: value.port, parameters: validateParameters(value.parameters ?? {}) };
	for (const key of ["executablePath", "modelPath", "mmprojPath"] as const) if (value[key]) profile[key] = absolutePath(value[key], key);
	if (value.modelId) {
		profile.modelId = text(value.modelId, "模型 ID", 512);
		if (profile.modelId.startsWith("-")) throw new Error("模型 ID 不能是命令行选项");
	}
	if (value.baseUrl) profile.baseUrl = loopbackUrl(value.baseUrl);
	if (value.llamaMode !== undefined) {
		if (engine !== "llamacpp" || !["single", "router"].includes(value.llamaMode as string)) throw new Error("无效的 llama.cpp 启动模式");
		profile.llamaMode = value.llamaMode as LocalModelProfile["llamaMode"];
	}
	for (const key of ["modelsDirectory", "modelsPresetPath"] as const)
		if (value[key]) {
			if (engine !== "llamacpp") throw new Error("模型路由配置仅支持 llama.cpp");
			profile[key] = absolutePath(value[key], key);
		}
	if (value.maxLoadedModels !== undefined) {
		if (engine !== "llamacpp" || typeof value.maxLoadedModels !== "number" || !Number.isInteger(value.maxLoadedModels) || value.maxLoadedModels < 1 || value.maxLoadedModels > 100) throw new Error("同时加载模型数应在 1 至 100 之间");
		profile.maxLoadedModels = value.maxLoadedModels;
	}
	if (value.lmstudioMode !== undefined) {
		if (engine !== "lmstudio" || !["external", "headless"].includes(value.lmstudioMode as string)) throw new Error("无效的 LM Studio 服务模式");
		profile.lmstudioMode = value.lmstudioMode as LocalModelProfile["lmstudioMode"];
	}
	return profile;
}
export function endpointFor(profile: LocalModelProfile): string {
	return profile.baseUrl ?? `http://127.0.0.1:${profile.port}/v1`;
}
