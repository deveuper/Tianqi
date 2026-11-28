import { defaultMoaPreferences, normalizeMoaPreferences } from "./moaPreferences";
import type { MoaPreferenceLibrary, MoaPreferences, MoaScope, MoaTemplate, MoaSaveRequest } from "./types/moa";

function template(id: string, name: string, names: string[], description: string, recommendation: string): MoaTemplate {
	return { id, name, description, recommendation, preferences: {
		proposals: names.slice(0, -3).map((role) => ({ name: role, model: "", prompt: `${role}：从自己的专业方向提出证据、方案与分歧，回应上一轮讨论。` })),
		reviewer: { name: names.at(-3)!, model: "", prompt: "比较各角色意见，以证据指出缺漏与待解决问题。" },
		final: { name: names.at(-2)!, model: "", prompt: "判断交付条件是否满足，决定继续讨论还是结束；说明依据与下一步。" },
		executor: { name: names.at(-1)!, model: "", prompt: "执行已批准范围，提供实际产物和验证证据。" },
		rounds: 3, forceRounds: true, timeoutMinutes: 15, tokenBudget: 60000,
	} };
}

/** Suggestions are descriptive only; shipped templates never select the user's models. */
export function defaultMoaTemplates(): MoaTemplate[] {
	return [
		template("code-style", "代码风格", ["代码设计师", "可维护性顾问", "质量编辑", "技术负责人", "开发者"], "比较设计、风格和维护成本。", "可考虑不同供应商的代码模型；自行选择当前已配置模型。"),
		template("writing", "写作审查", ["剧情策划", "读者代表", "次级编辑", "主编", "执笔作者"], "审查情节、人物、节奏与文字。", "可考虑 DeepSeek、GLM 系列；此处不自动选择模型或保证某个型号能力。"),
		template("video", "视频制作", ["创意策划", "文案编辑", "剪辑顾问", "视频导演", "制作执行"], "讨论脚本、镜头、素材与剪辑计划。", "可考虑 MiniMax、千问系列；使用当前目录里的真实模型。"),
		template("game", "游戏开发", ["玩法设计师", "引擎工程师", "游戏测试", "项目负责人", "游戏开发者"], "讨论玩法、工程实现和游戏测试。", "选择支持项目开发与审查的模型。"),
		template("effects", "特效软件", ["视觉设计师", "图形工程师", "效果审查", "技术导演", "特效开发者"], "比较视觉目标、图形实现和性能。", "选择熟悉图形、视频或工程的模型。"),
		template("frontend", "前端页面", ["交互设计师", "前端工程师", "可用性审查", "前端负责人", "页面开发者"], "讨论布局、交互、可访问性与页面实现。", "可考虑 Kimi 系列；不预填不存在或未配置的型号。"),
		template("backend", "后端应用", ["架构师", "后端工程师", "可靠性审查", "应用负责人", "应用开发者"], "讨论数据、接口、安全与可靠性。", "选择支持代码与系统分析的模型。"),
	];
}

export function defaultMoaLibrary(): MoaPreferenceLibrary {
	return { schemaVersion: 2, defaultTemplateId: "code-style", templates: defaultMoaTemplates(), projectOverrides: {}, sessionOverrides: {} };
}

export function normalizeMoaLibrary(value: unknown): MoaPreferenceLibrary {
	const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
	if (input.schemaVersion !== undefined && input.schemaVersion !== 2) throw new Error("不支持此 MoA 配置版本；原文件已保留。");
	if (input.schemaVersion !== 2) {
		const legacy = normalizeMoaPreferences(value, { allowUnconfigured: true });
		const library = defaultMoaLibrary();
		if (!legacy.ok) throw new Error(legacy.error);
		library.templates.unshift({ id: "legacy", name: "原有默认配置", preferences: legacy.preferences }); library.defaultTemplateId = "legacy";
		return library;
	}
	const defaults = defaultMoaLibrary();
	const templates: MoaTemplate[] = [];
	for (const raw of Array.isArray(input.templates) ? input.templates : []) {
		if (!raw || typeof raw !== "object" || typeof raw.id !== "string" || !/^[\w-]{1,80}$/.test(raw.id) || typeof raw.name !== "string" || !raw.name.trim() || raw.name.length > 80 || templates.some((item) => item.id === raw.id)) throw new Error("MoA 模板名称或 ID 无效。");
		const checked = normalizeMoaPreferences(raw.preferences, { allowUnconfigured: true });
		if (!checked.ok) throw new Error(checked.error);
		const { description: _description, recommendation: _recommendation, ...metadata } = raw;
		templates.push({ ...metadata, id: raw.id, name: raw.name.trim(), preferences: checked.preferences, ...(typeof raw.description === "string" ? { description: raw.description.slice(0, 1000) } : {}), ...(typeof raw.recommendation === "string" ? { recommendation: raw.recommendation.slice(0, 1000) } : {}) });
	}
	if (!templates.length) throw new Error("MoA 至少需要一个默认模板。");
	const overrides = (raw: unknown): Record<string, MoaPreferences> => {
		const entries: [string, MoaPreferences][] = [];
		for (const [key, preferences] of Object.entries(raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {})) {
			if (!key || key.length > 4096 || ["__proto__", "constructor", "prototype"].includes(key)) throw new Error("MoA 作用域无效。");
			const checked = normalizeMoaPreferences(preferences, { allowUnconfigured: true });
			if (!checked.ok) throw new Error(checked.error);
			entries.push([key, checked.preferences]);
		}
		return Object.fromEntries(entries);
	};
	return { ...input, ...defaults, templates, defaultTemplateId: templates.some((item) => item.id === input.defaultTemplateId) ? String(input.defaultTemplateId) : templates[0].id, projectOverrides: overrides(input.projectOverrides), sessionOverrides: overrides(input.sessionOverrides) };
}

export function moaProjectKey(path: string): string {
	const normalized = path.trim().replaceAll("\\", "/").replace(/\/$/, "");
	return /^[a-z]:(?:\/|$)/i.test(normalized) || normalized.startsWith("//") ? normalized.toLowerCase() : normalized;
}

export function resolveMoaPreferences(library: MoaPreferenceLibrary, scope?: MoaScope): { preferences: MoaPreferences; source: "global" | "project" | "session" } {
	if (scope?.sessionId && Object.hasOwn(library.sessionOverrides, scope.sessionId)) return { preferences: library.sessionOverrides[scope.sessionId], source: "session" };
	const project = scope?.projectPath ? moaProjectKey(scope.projectPath) : "";
	if (project && Object.hasOwn(library.projectOverrides, project)) return { preferences: library.projectOverrides[project], source: "project" };
	return { preferences: library.templates.find((item) => item.id === library.defaultTemplateId)?.preferences ?? defaultMoaPreferences(), source: "global" };
}

export function applyMoaSave(library: MoaPreferenceLibrary, value: unknown): { library: MoaPreferenceLibrary; scope?: MoaScope; templateId?: string } {
	const next = normalizeMoaLibrary(JSON.parse(JSON.stringify(library)));
	const request: Omit<MoaSaveRequest, "preferences"> & { preferences?: unknown } = value && typeof value === "object" && ("preferences" in value || "scope" in value || "clearOverride" in value || "templateId" in value) ? value as MoaSaveRequest : { preferences: value };
	const scope = request.scope;
	if (scope !== undefined && (!scope || typeof scope !== "object" || Array.isArray(scope))) throw new Error("MoA 作用域无效。");
	for (const key of [scope?.sessionId, scope?.projectPath]) if (key !== undefined && (typeof key !== "string" || !key.trim() || key.length > 4096 || ["__proto__", "constructor", "prototype"].includes(key) || /[\u0000-\u001f]/.test(key))) throw new Error("MoA 作用域无效。");
	if (request.clearOverride !== undefined && typeof request.clearOverride !== "boolean" || request.setDefault !== undefined && typeof request.setDefault !== "boolean") throw new Error("MoA 保存选项无效。");
	if (request.clearOverride) {
		if (scope?.sessionId) delete next.sessionOverrides[scope.sessionId];
		else if (scope?.projectPath) delete next.projectOverrides[moaProjectKey(scope.projectPath)];
		else throw new Error("请选择需要恢复默认值的项目或会话。");
	} else {
		const result = normalizeMoaPreferences(request.preferences, { allowUnconfigured: true });
		if (!result.ok) throw new Error(result.error);
		if (scope?.sessionId) next.sessionOverrides[scope.sessionId] = result.preferences;
		else if (scope?.projectPath) next.projectOverrides[moaProjectKey(scope.projectPath)] = result.preferences;
		else {
			const id = request.templateId ?? next.defaultTemplateId;
			if (typeof id !== "string" || !/^[\w-]{1,80}$/.test(id)) throw new Error("MoA 模板 ID 无效。");
			const existing = next.templates.find((template) => template.id === id);
			if (request.templateName !== undefined && typeof request.templateName !== "string") throw new Error("MoA 模板名称无效。");
			const name = request.templateName?.trim() ?? existing?.name ?? "自定义模板";
			if (!name || name.length > 80 || /[\u0000-\u001f]/.test(name)) throw new Error("MoA 模板名称无效。");
			if (existing) Object.assign(existing, { name, preferences: result.preferences });
			else next.templates.push({ id, name, preferences: result.preferences });
			if (request.setDefault) next.defaultTemplateId = id;
		}
	}
	return { library: next, scope, templateId: request.templateId };
}

export function moaRunCommand(preferences: MoaPreferences, task: string, implement = false): string {
	const checked = normalizeMoaPreferences(preferences);
	if (!checked.ok) throw new Error(checked.error);
	if (implement && !checked.preferences.executor?.model) throw new Error("实施模式需要先选择独立实施角色和模型。");
	if (!task.trim() || task.trim().length > 64_000) throw new Error("请填写 1 到 64000 字的任务；内容不会自动截断。");
	if (/^(?:开始|开始吧|运行|运行\s*moa|准备运行\s*moa|start|begin|go|run|run\s+moa)[\s.!！。]*$/i.test(task.trim())) throw new Error("请先在会话输入框说明要完成的具体目标，再使用 MoA。");
	const bytes = new TextEncoder().encode(JSON.stringify(checked.preferences));
	const base64 = btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join("")).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
	if (base64.length > 200_000) throw new Error("MoA 角色提示词总量过大，请精简后再运行。");
	return `/moa --config=${base64}${implement ? " --implement" : ""} ${task.trim()}`;
}

/** Display projection for the exact config prefix emitted by moaRunCommand.
 * Keep the full command in Pi history/agentMessage so configuration and resend work.
 * Ordinary text mentioning --config, other commands and task-body options are unchanged.
 */
export function moaDisplayCommand(message: string): string {
	return message.replace(/^(\s*\/moa)\s+--config=[A-Za-z0-9_-]+(?=\s|$)\s*/, "$1 ");
}

/** Desktop conversation IDs differ from Pi session IDs; carry the effective scope through the existing command. */
export function applyScopedMoaCommand(message: string, preferences: MoaPreferences): string {
	const trimmed = message.trim();
	if (!/^\/moa(?:\s|$)/.test(trimmed)) return message;
	const args = trimmed.replace(/^\/moa\s*/, "");
	if (!args || ["config", "models", "status", "stop", "pause", "resume"].includes(args) || /(?:^|\s)--config(?:=|\s|$)/.test(args)) return message;
	const implement = /(?:^|\s)--implement(?:\s|$)/.test(args);
	const roundsMatch = args.match(/(?:^|\s)--rounds(?:\s+|=)(\S+)/);
	const hasRounds = /(?:^|\s)--rounds(?:\s|=|$)/.test(args);
	const task = args.replace(/(?:^|\s)--implement(?=\s|$)/g, " ").replace(/(?:^|\s)--rounds(?:\s+|=)\S+/g, " ").trim();
	return moaRunCommand({ ...preferences, ...(hasRounds ? { rounds: roundsMatch ? Number(roundsMatch[1]) : NaN } : {}) }, task, implement);
}
