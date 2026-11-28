import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { LocalModelConfig } from "../../shared/types/localModels";
import { record, text, validateProfile } from "./localModelValidation";

export class LocalModelStore {
	constructor(readonly configPath: string) {}
	get(): LocalModelConfig {
		if (!existsSync(this.configPath)) return { version: 1, enabled: false, profiles: [] };
		const raw: unknown = JSON.parse(readFileSync(this.configPath, "utf8"));
		if (!record(raw) || raw.version !== 1 || typeof raw.enabled !== "boolean" || !Array.isArray(raw.profiles) || raw.profiles.length > 100) throw new Error("本地模型配置损坏；原文件已保留");
		const config: LocalModelConfig = { version: 1, enabled: raw.enabled, profiles: raw.profiles.map(validateProfile) };
		if (record(raw.managedRuntime)) {
			config.managedRuntime = { current: text(raw.managedRuntime.current, "运行时版本", 120) };
			if (raw.managedRuntime.previous) config.managedRuntime.previous = text(raw.managedRuntime.previous, "回退版本", 120);
		}
		return config;
	}
	save(config: LocalModelConfig): void {
		mkdirSync(dirname(this.configPath), { recursive: true });
		const tmp = `${this.configPath}.tmp`;
		writeFileSync(tmp, JSON.stringify(config, null, 2), { encoding: "utf8", mode: 0o600 });
		renameSync(tmp, this.configPath);
	}
}
