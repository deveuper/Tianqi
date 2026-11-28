import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultMoaPreferences, normalizeMoaPreferences } from "../../shared/moaPreferences";
import { applyMoaSave, defaultMoaLibrary, normalizeMoaLibrary, resolveMoaPreferences } from "../../shared/moaTemplates";
import type { MoaPreferenceLibrary, MoaPreferencesReadResult, MoaScope } from "../../shared/types/moa";
import { withMoaConfigLock } from "../../../packages/piagent-subagents/moaPreferencesLock";

const CONFIG_RELATIVE_PATH = join("extensions", "piagent-subagents", "moa-preferences.json");

/** Reads and atomically writes only the MoA extension's local preferences; API credentials stay in Pi auth files. */
export class MoaPreferenceStore {
	constructor(private readonly getAgentDir: () => string) {}

	private get configPath(): string {
		return join(this.getAgentDir(), CONFIG_RELATIVE_PATH);
	}

	private readLibrary(): MoaPreferenceLibrary {
		let content: string;
		try {
			content = readFileSync(this.configPath, "utf8");
		} catch (error) {
			if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") return defaultMoaLibrary();
			throw error;
		}
		return normalizeMoaLibrary(JSON.parse(content.replace(/^\uFEFF/, "")));
	}

	get(scope?: MoaScope): MoaPreferencesReadResult {
		const configPath = this.configPath;
		try {
			const library = this.readLibrary();
			const resolved = resolveMoaPreferences(library, scope);
			return { configPath, configured: normalizeMoaPreferences(resolved.preferences).ok, ...resolved, templates: library.templates, defaultTemplateId: library.defaultTemplateId };
		} catch (error) {
			return { configPath, configured: false, preferences: defaultMoaPreferences(), error: error instanceof Error ? error.message : String(error) };
		}
	}

	save(value: unknown): MoaPreferencesReadResult {
		return withMoaConfigLock(this.configPath, () => this.saveLocked(value));
	}

	private saveLocked(value: unknown): MoaPreferencesReadResult {
		const { library, scope, templateId } = applyMoaSave(this.readLibrary(), value);
		const agentDir = this.getAgentDir();
		const configPath = join(agentDir, CONFIG_RELATIVE_PATH);
		const directory = join(agentDir, "extensions", "piagent-subagents");
		mkdirSync(directory, { recursive: true, mode: 0o700 });
		const temporaryPath = `${configPath}.${process.pid}.${randomUUID()}.tmp`;
		try {
			writeFileSync(temporaryPath, `${JSON.stringify(library, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
			renameSync(temporaryPath, configPath);
		} catch (error) {
			try {
				if (existsSync(temporaryPath)) unlinkSync(temporaryPath);
			} catch {
				// Preserve the original write error; stale temp cleanup is best effort.
			}
			throw error;
		}
		const saved = this.get(scope);
		if (!scope?.sessionId && !scope?.projectPath && templateId) {
			const selected = library.templates.find((template) => template.id === templateId);
			if (selected) return { ...saved, preferences: selected.preferences, configured: normalizeMoaPreferences(selected.preferences).ok };
		}
		return saved;
	}
}
