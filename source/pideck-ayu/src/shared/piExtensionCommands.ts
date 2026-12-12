/** Boss commands must reach the registered extension intact, including from older clients. */
export function isBossCommand(text?: string): boolean {
	return typeof text === "string" && /^\s*\/boss(?:\s|$)/.test(text);
}

export function isBossSessionInit(text: string): boolean {
	return /^\/boss +\s*(?:on|start)$/.test(text.trim());
}

export function isTargetedBossCancel(text: string): boolean {
	return /^\/boss +cancel +[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(text.trim());
}

/** Control an in-flight handoff even when ordinary chat messages are queued until idle. */
export function isImmediateBossControl(text?: string): boolean {
	return typeof text === "string" && (isTargetedBossCancel(text) || /^\/boss +(?:cancel|off|status|revoke +(?:codex|claude|dsh|zcode))$/.test(text.trim()));
}
