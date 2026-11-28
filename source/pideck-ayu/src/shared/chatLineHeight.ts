export const CHAT_LINE_HEIGHTS = ["compact", "default", "relaxed"] as const;

export type ChatLineHeight = (typeof CHAT_LINE_HEIGHTS)[number];

export function normalizeChatLineHeight(value: unknown): ChatLineHeight {
	return CHAT_LINE_HEIGHTS.find((preset) => preset === value) ?? "default";
}
