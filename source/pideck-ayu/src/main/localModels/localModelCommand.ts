import { basename, dirname, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { LocalBatImport, LocalModelParameters, LocalModelProfile, LocalRuntimeCapabilities } from "../../shared/types/localModels";
import { validateProfile } from "./localModelValidation";

export const PARAMETER_FLAGS: Record<keyof LocalModelParameters, string> = {
	contextSize: "--ctx-size",
	gpuLayers: "--gpu-layers",
	threads: "--threads",
	batchSize: "--batch-size",
	parallel: "--parallel",
	temperature: "--temp",
	topP: "--top-p",
	topK: "--top-k",
	minP: "--min-p",
	repeatPenalty: "--repeat-penalty",
	seed: "--seed",
	flashAttention: "--flash-attn",
	cacheTypeK: "--cache-type-k",
	cacheTypeV: "--cache-type-v",
	reasoningBudget: "--reasoning-budget",
	specType: "--spec-type",
	draftModelPath: "--model-draft",
};
export function parseCapabilities(executablePath: string, help: string): LocalRuntimeCapabilities {
	const specLine = help.match(/--spec-type[ \t]+([^\r\n]+)/)?.[1] ?? "";
	const specTypes = specLine.split(/[ ,|]+/).filter((value) => /^(?:none|draft(?:-[a-z0-9]+)*|mtp|ngram(?:-[a-z0-9]+)+)$/.test(value));
	return { executablePath, flags: [...new Set(help.match(/--[a-z][a-z0-9-]*/g) ?? [])], help: help.slice(0, 65000), specTypes };
}
export function llamaArgs(profile: LocalModelProfile, capabilities: LocalRuntimeCapabilities): string[] {
	const flags = new Set(capabilities.flags);
	const args = ["--host", "127.0.0.1", "--port", String(profile.port)];
	if (profile.llamaMode === "router") {
		if (!profile.modelsDirectory && !profile.modelsPresetPath) throw new Error("路由模式需要模型目录或 INI 预设文件");
		for (const [flag, value] of [
			["--models-dir", profile.modelsDirectory],
			["--models-preset", profile.modelsPresetPath],
			["--models-max", profile.maxLoadedModels ?? 1],
		] as const) {
			if (value === undefined) continue;
			if (!flags.has(flag)) throw new Error(`当前运行时不支持路由参数 ${flag}`);
			args.push(flag, String(value));
		}
		if (flags.has("--offline")) args.push("--offline");
		if (profile.parameters.draftModelPath || (profile.parameters.specType && profile.parameters.specType !== "none")) throw new Error("路由的草稿模型及 MTP 应在每个模型的 INI 预设中配置");
	} else {
		if (!profile.modelPath) throw new Error("请选择 GGUF 模型文件");
		args.push("--model", profile.modelPath);
		if (profile.modelId && flags.has("--alias")) args.push("--alias", profile.modelId);
		if (profile.mmprojPath) {
			if (!flags.has("--mmproj")) throw new Error("此 llama.cpp 不支持视觉投影参数 --mmproj");
			args.push("--mmproj", profile.mmprojPath);
		}
	}
	for (const [key, value] of Object.entries(profile.parameters)) {
		if (value === undefined) continue;
		const flag = PARAMETER_FLAGS[key as keyof LocalModelParameters];
		if (!flags.has(flag)) throw new Error(`当前运行时不支持 ${flag}；请清除此参数或升级`);
		let actualValue = String(value);
		if (key === "specType") {
			const candidates = value === "mtp" ? ["draft-mtp", "mtp"] : value === "draft" ? ["draft-simple", "draft"] : [String(value)];
			const supported = capabilities.specTypes ?? parseCapabilities(capabilities.executablePath, capabilities.help).specTypes ?? [];
			const match = candidates.find((candidate) => supported.includes(candidate));
			if (!match) throw new Error(`当前运行时未报告 ${value} 推测解码能力`);
			actualValue = match;
		}
		args.push(flag, actualValue);
	}
	return args;
}

/** Parse one known llama-server invocation; BAT is never executed or sourced. */
export function importBat(text: string, baseDir: string): LocalBatImport {
	if (text.length > 128 * 1024 || text.includes("\0")) throw new Error("BAT 内容过长或无效");
	const warnings: string[] = [];
	const lines = text.replace(/\^\r?\n/g, " ").split(/\r?\n/);
	const commands = lines.filter((line) => /(?:^|[\\\s"]|%~dp0)(?:llama-server|server)\.exe(?:"|\s|$)/i.test(line));
	if (commands.length !== 1) throw new Error("仅支持恰好一条 llama-server.exe 启动命令的 BAT");
	let line = commands[0]
		.trim()
		.replace(/^@/, "")
		.replace(/^start\s+(?:"[^"\r\n]*"\s+)?(?:\/b\s+)?/i, "");
	// %~dp0 is the only expansion we recognize; never interpolate environment variables.
	line = line.replace(/%~dp0/gi, `${baseDir.replace(/[\\/]+$/, "")}\\`);
	if (/[&|<>`!%^]/.test(line)) throw new Error("启动行包含未支持的变量或 Shell 操作符，拒绝导入");
	const tokens = line.match(/"[^"\r\n]*"|[^\s"]+/g)?.map((token) => token.replace(/^"|"$/g, "")) ?? [];
	if (!tokens.length || !/^(llama-server|server)\.exe$/i.test(basename(tokens[0]))) throw new Error("不支持的 BAT 启动程序");
	const aliases: Record<string, string> = { "-m": "--model", "-c": "--ctx-size", "-ngl": "--gpu-layers", "-t": "--threads", "-b": "--batch-size", "-np": "--parallel", "-fa": "--flash-attn", "-md": "--model-draft" };
	const params: Record<string, unknown> = {};
	const draft: LocalModelProfile = { id: randomUUID(), name: basename(baseDir) || "BAT 导入", engine: "llamacpp", executablePath: resolve(baseDir, tokens[0]), port: 8080, parameters: {} };
	for (let i = 1; i < tokens.length; i++) {
		const flag = aliases[tokens[i]] ?? tokens[i];
		const value = tokens[++i];
		if (value === undefined) throw new Error(`参数 ${flag} 缺少值`);
		if (flag === "--host") {
			if (!["127.0.0.1", "localhost", "::1"].includes(value)) warnings.push("已将原 BAT 的监听地址限制到 127.0.0.1");
		} else if (flag === "--port") draft.port = Number(value);
		else if (flag === "--model") draft.modelPath = resolve(baseDir, value);
		else if (flag === "--mmproj") draft.mmprojPath = resolve(baseDir, value);
		else if (flag === "--alias") draft.modelId = value;
		else if (flag === "--models-dir") {
			draft.llamaMode = "router";
			draft.modelsDirectory = resolve(baseDir, value);
		} else if (flag === "--models-preset") {
			draft.llamaMode = "router";
			draft.modelsPresetPath = resolve(baseDir, value);
		} else if (flag === "--models-max") draft.maxLoadedModels = Number(value);
		else {
			const key = Object.entries(PARAMETER_FLAGS).find(([, item]) => item === flag)?.[0];
			if (!key) throw new Error(`BAT 包含未支持的启动选项 ${flag}，请手动配置`);
			params[key] = key === "draftModelPath" ? resolve(baseDir, value) : key === "specType" ? (value === "draft-mtp" ? "mtp" : value === "draft-simple" ? "draft" : value) : ["flashAttention", "cacheTypeK", "cacheTypeV"].includes(key) ? value : Number(value);
		}
	}
	draft.parameters = params as LocalModelParameters;
	if (draft.llamaMode === "router" && draft.modelPath) throw new Error("BAT 同时包含单模型与路由参数，请手动选择启动模式");
	if (lines.some((item) => item.trim() && !/^\s*(?:@?echo\b|rem\b|::|pause\b)/i.test(item) && item !== commands[0])) warnings.push("只导入识别到的模型启动参数，其余 BAT 行不会执行");
	return { profile: validateProfile(draft), warnings };
}
