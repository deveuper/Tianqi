import { sortModelRows } from "../../shared/modelOrder";
import type { FetchedModel } from "../../shared/types/fetchedModel";

export const MODEL_LIST_MAX_PAGES = 20;
export const MODEL_LIST_TOTAL_TIMEOUT_MS = 30_000;

/** Only reuse the original endpoint and change its protocol cursor; never follow a server-supplied URL. */
export function nextModelListPageUrl(body: unknown, currentUrl: string, api: string): string | undefined {
	if (!body || typeof body !== "object" || Array.isArray(body)) return undefined;
	const data = body as Record<string, unknown>;
	let parameter: string;
	let cursor: unknown;
	if (api === "anthropic-messages" && data.has_more === true) {
		parameter = "after_id";
		cursor = data.last_id;
	} else if (api === "google-generative-ai" && data.nextPageToken !== undefined && data.nextPageToken !== null && data.nextPageToken !== "") {
		parameter = "pageToken";
		cursor = data.nextPageToken;
	} else {
		return undefined;
	}
	if (typeof cursor !== "string" || !cursor.trim() || cursor.length > 4096 || /[\x00-\x1f\x7f]/.test(cursor)) throw new Error("Invalid model list pagination cursor");
	const url = new URL(currentUrl);
	url.searchParams.set(parameter, cursor);
	return url.toString();
}

/** Keep the first declaration of each model and the existing global display order. */
export function mergeModelListPages(pages: readonly FetchedModel[][]): FetchedModel[] {
	const models = new Map<string, FetchedModel>();
	for (const page of pages) for (const model of page) if (!models.has(model.id)) models.set(model.id, model);
	return sortModelRows([...models.values()]);
}
