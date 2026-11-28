import { SESSION_CONVERSATION_RESULT_LIMIT, type SessionConversationExcerpt, type SessionConversationSearchContext, type SessionConversationSearchResult } from "../../shared/types/sessionConversationSearch";
import { readSessionConversationText } from "./sessionConversationText";

type ConversationEntry = {
	id: string;
	role?: string;
	byteLength: number;
	contextEditSource?: { byteLength: number };
};

type ConversationPageReader<T> = (entries: T[]) => Promise<unknown[]>;

const SEARCH_MAX_ENTRIES = 32_000;
const SEARCH_MAX_BYTES = 64 * 1024 * 1024;
const SEARCH_BATCH_SIZE = 12;
const SEARCH_BATCH_BYTES = 4 * 1024 * 1024;
const CONTEXT_NEIGHBORS = 2;
const CONTEXT_NEIGHBOR_SCAN = 48;

function isConversationEntry(entry: ConversationEntry): boolean {
	return entry.role === "user" || entry.role === "assistant";
}

function entryBytes(entry: ConversationEntry): number {
	return entry.byteLength + (entry.contextEditSource?.byteLength ?? 0);
}

function literalPattern(query: string): RegExp {
	return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "iu");
}

function matchedExcerpt(text: string, match: RegExpExecArray, radius: number): SessionConversationExcerpt {
	const from = Math.max(0, match.index - radius);
	const end = match.index + match[0].length;
	const until = Math.min(text.length, end + radius);
	return {
		before: (from > 0 ? "…" : "") + text.slice(from, match.index),
		match: match[0],
		after: text.slice(end, until) + (until < text.length ? "…" : ""),
	};
}

/** Query one active history snapshot. Non-message entries and excluded roles never enter the read batch. */
export async function searchHistoryConversation<T extends ConversationEntry>(entries: readonly T[], query: string, readMessages: ConversationPageReader<T>, isCurrent: () => boolean, firstMatchOnly = false): Promise<SessionConversationSearchResult> {
	const hits: SessionConversationSearchResult["hits"] = [];
	const pattern = literalPattern(query);
	let partial = false;
	let bytesRead = 0;
	let cursor = entries.length - 1;
	let examined = 0;

	while (cursor >= 0 && examined < SEARCH_MAX_ENTRIES && isCurrent()) {
		const batch: T[] = [];
		let batchBytes = 0;
		while (cursor >= 0 && examined < SEARCH_MAX_ENTRIES && batch.length < SEARCH_BATCH_SIZE) {
			const entry = entries[cursor];
			const size = isConversationEntry(entry) ? entryBytes(entry) : 0;
			if (size > SEARCH_BATCH_BYTES) {
				partial = true;
			} else if (size > 0) {
				if (bytesRead + batchBytes + size > SEARCH_MAX_BYTES) break;
				if (batchBytes + size > SEARCH_BATCH_BYTES) break;
				batch.push(entry);
				batchBytes += size;
			}
			cursor -= 1;
			examined += 1;
		}
		if (batch.length === 0) break;
		bytesRead += batchBytes;
		const page = await readMessages(batch);
		if (!isCurrent()) return { hits: [], partial: false };
		for (const [i, message] of page.entries()) {
			const body = readSessionConversationText(message);
			if (!body) continue;
			const match = pattern.exec(body.text);
			if (!match) continue;
			if (hits.length === SESSION_CONVERSATION_RESULT_LIMIT) return { hits, partial: true };
			hits.push({ entryId: batch[i].id, role: body.role, excerpt: matchedExcerpt(body.text, match, 88) });
			if (firstMatchOnly) return { hits, partial };
		}
	}
	return { hits, partial: partial || cursor >= 0 };
}

/** Read the selected message and nearby conversation lines without expanding the timeline's cache. */
export async function readHistoryConversationContext<T extends ConversationEntry>(entries: readonly T[], entryId: string, query: string, readMessages: ConversationPageReader<T>): Promise<SessionConversationSearchContext | null> {
	const position = entries.findIndex((entry) => entry.id === entryId);
	const target = entries[position];
	if (!target || !isConversationEntry(target) || entryBytes(target) > SEARCH_BATCH_BYTES) return null;
	let batchBytes = entryBytes(target);
	const batch = [target];
	for (const step of [-1, 1]) {
		let count = 0;
		for (let distance = 1; distance <= CONTEXT_NEIGHBOR_SCAN && count < CONTEXT_NEIGHBORS; distance += 1) {
			const entry = entries[position + step * distance];
			if (!entry) break;
			const size = entryBytes(entry);
			if (!isConversationEntry(entry) || batchBytes + size > SEARCH_BATCH_BYTES) continue;
			if (step < 0) batch.unshift(entry);
			else batch.push(entry);
			batchBytes += size;
			count += 1;
		}
	}
	const page = await readMessages(batch);
	const pattern = literalPattern(query);
	const messages: SessionConversationSearchContext["messages"] = [];
	for (const [i, message] of page.entries()) {
		const body = readSessionConversationText(message);
		if (!body) continue;
		const id = batch[i].id;
		const match = id === entryId ? pattern.exec(body.text) : null;
		if (id === entryId && !match) return null;
		const excerpt = match ? matchedExcerpt(body.text, match, 3000) : { before: body.text.length > 2000 ? body.text.slice(0, 2000) + "…" : body.text };
		messages.push({ entryId: id, role: body.role, excerpt });
	}
	return messages.some((message) => message.entryId === entryId) ? { entryId, messages } : null;
}
