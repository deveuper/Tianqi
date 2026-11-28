import { isLocalModelEndpoint } from "../../shared/localModelProviders";
import { sortModelRows } from "../../shared/modelOrder";
import type { FetchedModel } from "../../shared/types/fetchedModel";
import type { ModelCapabilityCandidate } from "../pi/modelCapabilityMatch";
import { parseThinkingLevelMap } from "../pi/modelCapabilityMatch";
import type { PiAiCatalogEntry } from "../pi/piAiBuiltinCatalog";
import { positiveInt } from "../pi/piAiBuiltinCatalog";

function endpointKey(value: string | undefined): string | undefined {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || isLocalModelEndpoint(value)) return undefined;
		return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
	} catch {
		return undefined;
	}
}

/** Only catalog entries for this exact service endpoint and protocol become candidates. */
export function getOfflineProviderCatalog(baseUrl: string, apiType: string, bundled: readonly PiAiCatalogEntry[], installed: readonly ModelCapabilityCandidate[]): FetchedModel[] {
	const endpoint = endpointKey(baseUrl);
	if (!endpoint) return [];
	const rows = new Map<string, FetchedModel>();
	// Current official Pi takes priority; the bundled catalog only fills missing fields.
	for (const entry of [...installed, ...bundled]) {
		if (entry.api !== apiType || endpointKey(entry.baseUrl) !== endpoint) continue;
		const id = entry.id.trim();
		if (!id) continue;
		const row: FetchedModel = rows.get(id) ?? { id };
		const input = entry.input?.filter((kind) => kind === "text" || kind === "image");
		const fields: Omit<FetchedModel, "id"> = {
			name: entry.name?.trim() || undefined,
			contextWindow: positiveInt(entry.contextWindow),
			maxTokens: positiveInt(entry.maxTokens),
			reasoning: typeof entry.reasoning === "boolean" ? entry.reasoning : undefined,
			input: input?.length ? [...input] : undefined,
			thinkingLevelMap: parseThinkingLevelMap(entry.thinkingLevelMap),
		};
		for (const [field, value] of Object.entries(fields)) {
			if (row[field as keyof FetchedModel] === undefined && value !== undefined) Object.assign(row, { [field]: value });
		}
		rows.set(id, row);
	}
	return sortModelRows([...rows.values()]);
}
