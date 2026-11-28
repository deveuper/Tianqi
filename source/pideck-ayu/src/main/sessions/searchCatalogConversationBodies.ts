import { canSearchSessionConversation, type CatalogConversationSearchResult, type SessionConversationSearchResult } from "../../shared/types/sessionConversationSearch";
import type { SessionCatalogEntry } from "./SessionCatalog";

const MAX_SESSIONS = 80;
const MAX_HIT_SESSIONS = 30;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const SEARCH_FILE_BUDGET = 24 * 1024 * 1024;

export async function searchCatalogConversationBodies(input: {
	entries: readonly SessionCatalogEntry[];
	projectIds: ReadonlySet<string>;
	getCurrent: (sessionId: string) => SessionCatalogEntry | undefined;
	isCurrent: () => boolean;
	read: (filePath: string, allowRead: (bytes: number) => boolean, isCurrent: () => boolean) => Promise<SessionConversationSearchResult | undefined>;
}): Promise<CatalogConversationSearchResult> {
	const candidates = input.entries
		.filter(canSearchSessionConversation)
		.filter((entry) => input.projectIds.has(entry.projectId))
		.sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
	const sessions: CatalogConversationSearchResult["sessions"] = [];
	let bytesLeft = SEARCH_FILE_BUDGET;
	let partial = candidates.length > MAX_SESSIONS;
	const allowRead = (bytes: number) => {
		if (bytes > MAX_FILE_BYTES || bytes > bytesLeft) return false;
		bytesLeft -= bytes;
		return true;
	};
	for (const entry of candidates.slice(0, MAX_SESSIONS)) {
		if (!input.isCurrent()) return { sessions: [], partial: false };
		if (sessions.length === MAX_HIT_SESSIONS || bytesLeft === 0) {
			partial = true;
			break;
		}
		try {
			const result = await input.read(entry.filePath, allowRead, input.isCurrent);
			const current = input.getCurrent(entry.id);
			if (!canSearchSessionConversation(current) || current.filePath !== entry.filePath || current.projectId !== entry.projectId) continue;
			const hit = result?.hits[0];
			if (hit) sessions.push({ sessionId: entry.id, projectId: current.projectId, title: current.title, hit });
			else if (!result || result.partial) partial = true;
		} catch {
			partial = true;
		}
	}
	return input.isCurrent() ? { sessions, partial } : { sessions: [], partial: false };
}
