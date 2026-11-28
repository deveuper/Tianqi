import type { FetchedModel } from "../../shared/types/fetchedModel";
import type { AvailableModel } from "../../shared/types/agent";
import type { ModelCapabilityCandidate } from "../pi/modelCapabilityMatch";
import type { PiAiCatalogIndex } from "../pi/piAiBuiltinCatalog";
import { resolveModelSpecFromCatalogs } from "../pi/modelCapabilityResolver";
import { isLocalModelEndpoint } from "../../shared/localModelProviders";

/** Listing wins per field. Metadata can only fill blanks, never change ids or routing. */
export function enrichProviderModels(models: readonly FetchedModel[], baseUrl: string, index: PiAiCatalogIndex, runtime?: readonly AvailableModel[], installed?: readonly ModelCapabilityCandidate[], api?: string): FetchedModel[] {
	if (isLocalModelEndpoint(baseUrl)) return [...models];
	const normalizeApi = (value: string | undefined) => value === "openai-chat-completions" ? "openai-completions" : value;
	return models.map((model) => {
		const spec = resolveModelSpecFromCatalogs({ providerName: "", baseUrl, modelId: model.id, modelName: model.name }, index, runtime, installed);
		if (!spec) return model;
		const next = { ...model };
		for (const field of ["contextWindow", "maxTokens", "reasoning", "input", "thinkingLevelMap"] as const) {
			if (field === "thinkingLevelMap" && api && normalizeApi(spec.api) !== normalizeApi(api)) continue;
			if (next[field] === undefined && spec[field] !== undefined) Object.assign(next, { [field]: spec[field] });
		}
		return next;
	});
}
