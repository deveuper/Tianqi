import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AvailableModel } from "../../shared/types";
import type { ConfigManager } from "../config/ConfigManager";

/** A user-confirmed whitelist addition preserves every existing restriction and setting. */
export async function authorizeMoaModels(value: unknown, config: Pick<ConfigManager, "getSettingsConfig" | "saveSettingsConfig">, available: readonly AvailableModel[], agentDir: string): Promise<{ authorized: true; models: string[] }> {
	if (
		!value ||
		typeof value !== "object" ||
		Array.isArray(value) ||
		!("consent" in value) ||
		value.consent !== true ||
		!("models" in value) ||
		!Array.isArray(value.models) ||
		value.models.length < 2 ||
		value.models.length > 16 ||
		value.models.some((model) => typeof model !== "string" || !available.some((known) => `${known.provider}/${known.id}` === model))
	)
		throw new Error("请明确授权当前已配置的MoA角色模型；未知模型不会加入子Agent范围。");
	const models: string[] = Array.from(new Set(value.models));
	const loaded = await config.getSettingsConfig();
	if (loaded.diagnostic || !loaded.parsed || typeof loaded.parsed !== "object") throw new Error("子Agent设置无法安全读取；原配置保留。");
	const settings = loaded.parsed;
	const subagents = settings.subagents;
	if (subagents !== undefined && (!subagents || typeof subagents !== "object" || Array.isArray(subagents))) throw new Error("子Agent设置格式无效；未覆盖原配置。");
	const scope = subagents && "modelScope" in subagents ? subagents.modelScope : undefined;
	if (scope === undefined) return { authorized: true, models };
	if (!scope || typeof scope !== "object" || Array.isArray(scope) || !("allow" in scope) || !Array.isArray(scope.allow) || scope.allow.some((pattern) => typeof pattern !== "string")) throw new Error("子Agent模型范围格式无效；请先在设置中修复。");
	const existingAllow = scope.allow;
	const allow = Array.from(new Set([...existingAllow, ...models]));
	if (models.every((model) => existingAllow.includes(model))) return { authorized: true, models };
	const backupDir = join(agentDir, "extensions", "piagent-subagents", "settings-backups");
	await mkdir(backupDir, { recursive: true });
	await writeFile(join(backupDir, `${randomUUID()}.json`), loaded.raw, { encoding: "utf8", flag: "wx", mode: 0o600 });
	const saved = await config.saveSettingsConfig({ ...settings, subagents: { ...subagents, modelScope: { ...scope, allow } } }, loaded.revision);
	if (!saved.valid) throw new Error(saved.error ?? "子Agent模型范围保存失败；原配置备份保留。");
	return { authorized: true, models };
}
