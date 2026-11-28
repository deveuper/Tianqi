import type { PiUpdateProgress } from "./types/app";

export const PI_UPDATE_PROGRESS_PREFIX = "PIAGENT_UPDATE_PROGRESS ";

export function parsePiUpdateProgress(line: string): PiUpdateProgress | null {
	if (!line.startsWith(PI_UPDATE_PROGRESS_PREFIX) || line.length > 1024) return null;
	try {
		const value = JSON.parse(line.slice(PI_UPDATE_PROGRESS_PREFIX.length));
		if (!value || !["checking", "preparing", "installing", "verifying", "activating", "done", "error"].includes(value.phase)) return null;
		if (value.message !== undefined && (typeof value.message !== "string" || value.message.length > 240 || /[\u0000-\u001f]/.test(value.message))) return null;
		return { phase: value.phase, ...(value.message ? { message: value.message } : {}) };
	} catch { return null; }
}
