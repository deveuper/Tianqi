import type { ModelsFile, SettingsFile } from "./configTypes";

const MIN_THRESHOLD_PERCENT = 10;
const MAX_THRESHOLD_PERCENT = 100;
const MIN_SUMMARY_RESERVE_TOKENS = 4096;

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function clampCompactionThresholdPercent(value: number): number {
	return Math.max(MIN_THRESHOLD_PERCENT, Math.min(MAX_THRESHOLD_PERCENT, Math.round(value)));
}

function reserveForThreshold(contextWindow: number, percent: number): number {
	const requested = Math.ceil((contextWindow * (100 - clampCompactionThresholdPercent(percent))) / 100);
	// Pi also uses reserveTokens as the summary output budget, so zero at 100% would disable useful summaries.
	return Math.max(requested, Math.min(MIN_SUMMARY_RESERVE_TOKENS, contextWindow - 1));
}

/** Map a context percentage onto Pi's supported per-model reserveTokens setting. */
export function applyCompactionThresholdPercent(compaction: SettingsFile, models: ModelsFile | undefined, percent: number, preserveExisting = false): SettingsFile {
	const thresholdPercent = clampCompactionThresholdPercent(percent);
	const rawOverrides = compaction.modelOverrides;
	const overrides: Record<string, unknown> = isRecord(rawOverrides) ? { ...rawOverrides } : {};
	if (!models) return { ...compaction, modelOverrides: overrides };

	for (const [provider, config] of Object.entries(models.providers)) {
		for (const model of config.models) {
			if (typeof model.contextWindow !== "number" || !Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0) continue;
			const key = `${provider}/${model.id}`;
			const current = overrides[key];
			const currentOverride = isRecord(current) ? current : {};
			if (preserveExisting && typeof currentOverride.reserveTokens === "number" && Number.isSafeInteger(currentOverride.reserveTokens) && currentOverride.reserveTokens >= 0) continue;
			const reserveTokens = reserveForThreshold(model.contextWindow, thresholdPercent);
			overrides[key] = { ...currentOverride, reserveTokens };
		}
	}
	return { ...compaction, modelOverrides: overrides };
}

/** Recover the slider value only when saved per-model overrides describe one shared percentage. */
export function resolveCompactionThresholdPercent(compaction: SettingsFile, models: ModelsFile | undefined): number {
	const overrides = compaction.modelOverrides;
	if (!models || !isRecord(overrides)) return 90;
	const values: Array<{ contextWindow: number; reserveTokens: number }> = [];
	for (const [provider, config] of Object.entries(models.providers)) {
		for (const model of config.models) {
			if (typeof model.contextWindow !== "number" || !Number.isSafeInteger(model.contextWindow) || model.contextWindow <= 0) continue;
			const override = overrides[`${provider}/${model.id}`];
			if (!isRecord(override)) continue;
			const reserveTokens = override.reserveTokens;
			if (typeof reserveTokens !== "number" || !Number.isSafeInteger(reserveTokens) || reserveTokens < 0) continue;
			values.push({ contextWindow: model.contextWindow, reserveTokens });
		}
	}
	for (let percent = MAX_THRESHOLD_PERCENT; percent >= MIN_THRESHOLD_PERCENT; percent -= 1) {
		if (values.length > 0 && values.every((value) => reserveForThreshold(value.contextWindow, percent) === value.reserveTokens)) return percent;
	}
	return 90;
}
