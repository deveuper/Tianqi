import type { SessionRecord } from "./session";

export const SESSION_CONVERSATION_QUERY_LIMIT = 256;
export const SESSION_CONVERSATION_RESULT_LIMIT = 100;

export type SessionConversationExcerpt = {
	before: string;
	match?: string;
	after?: string;
};

export type SessionConversationSearchHit = {
	entryId: string;
	role: "user" | "assistant";
	excerpt: SessionConversationExcerpt;
};

export type SessionConversationSearchResult = {
	hits: SessionConversationSearchHit[];
	partial: boolean;
};

export type SessionConversationSearchContext = {
	entryId: string;
	messages: SessionConversationSearchHit[];
};

export type CatalogConversationHit = {
	sessionId: string;
	projectId: string;
	title: string;
	hit: SessionConversationSearchHit;
};

export type CatalogConversationSearchResult = {
	sessions: CatalogConversationHit[];
	partial: boolean;
};

type ConversationOwner = Pick<SessionRecord, "filePath" | "status" | "noSession" | "source" | "backend">;

export function canSearchSessionConversation<T extends ConversationOwner>(session: T | undefined): session is T & { filePath: string } {
	return Boolean(session?.filePath && session.status === "active" && !session.noSession && session.source === "pi" && (session.backend === undefined || session.backend === "pi"));
}
