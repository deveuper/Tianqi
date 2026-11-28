import { ipcMain } from "electron";
import type { AvailableModel, MoaConfigSnapshot } from "../../shared/types";
import type { MoaScope } from "../../shared/types/moa";
import type { MoaPreferenceStore } from "../moa/moaPreferences";
import { ipcChannels } from "../../shared/ipc";

export function registerMoaIpc(deps: {
	store: MoaPreferenceStore;
	listModels: (refresh: boolean) => Promise<AvailableModel[]>;
	validateScope?: (scope: MoaScope) => MoaScope | void | Promise<MoaScope | void>;
	authorizeModels?: (request: unknown, models: AvailableModel[]) => Promise<{ authorized: true; models: string[] }>;
}): void {
	const checkedScope = async (raw: unknown): Promise<MoaScope | undefined> => {
		if (raw === undefined) return undefined;
		if (!raw || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).some((key) => key !== "projectPath" && key !== "sessionId")) throw new Error("MoA 作用域无效。");
		const projectPath = "projectPath" in raw ? raw.projectPath : undefined;
		const sessionId = "sessionId" in raw ? raw.sessionId : undefined;
		for (const value of [projectPath, sessionId]) if (value !== undefined && (typeof value !== "string" || !value.trim() || value.length > 4096 || /[\u0000-\u001f]/.test(value))) throw new Error("MoA 作用域无效。");
		const scope: MoaScope = { ...(typeof projectPath === "string" ? { projectPath } : {}), ...(typeof sessionId === "string" ? { sessionId } : {}) };
		return (await deps.validateScope?.(scope)) ?? scope;
	};
	ipcMain.handle(ipcChannels.moaGetConfig, async (_event, refresh: unknown, rawScope?: unknown): Promise<MoaConfigSnapshot> => {
		const scope = await checkedScope(rawScope);
		const [stored, models] = await Promise.all([Promise.resolve(deps.store.get(scope)), deps.listModels(refresh === true).catch(() => [])]);
		return { ...stored, models };
	});
	ipcMain.handle(ipcChannels.moaSaveConfig, async (_event, preferences: unknown) => {
		if (preferences && typeof preferences === "object" && "scope" in preferences) preferences = { ...preferences, scope: await checkedScope(preferences.scope) };
		return deps.store.save(preferences);
	});
	ipcMain.handle(ipcChannels.moaAuthorizeModels, async (_event, request: unknown, rawScope: unknown) => {
		const scope = await checkedScope(rawScope);
		if (!scope?.sessionId || !deps.authorizeModels) throw new Error("请在当前会话确认MoA模型授权。");
		return deps.authorizeModels(request, await deps.listModels(false));
	});
}
