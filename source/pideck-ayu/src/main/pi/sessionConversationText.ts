import { moaDisplayCommand } from "../../shared/moaTemplates";
import { readHostPromptDisplay } from "./hostPromptDisplay";
import { extractMessageText } from "./messageContent";

export type SessionConversationText = { role: "user" | "assistant"; text: string };

/** User-visible text for history search and export. Tool calls, images and reasoning are separate content blocks. */
export function readSessionConversationText(message: unknown): SessionConversationText | undefined {
	if (typeof message !== "object" || message === null || !("role" in message) || !("content" in message)) return;
	const { role, content } = message;
	if (role !== "user" && role !== "assistant") return;
	const body = Array.isArray(content) ? content.filter((block: unknown) => typeof block === "string" || (typeof block === "object" && block !== null && "type" in block && block.type === "text")) : content;
	const raw = extractMessageText(body);
	const text = role === "user" ? (readHostPromptDisplay(raw)?.displayText ?? moaDisplayCommand(raw)) : raw;
	if (text.trim()) return { role, text };
}
