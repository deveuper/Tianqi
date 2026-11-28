export type SessionNavigation = { entries: string[]; cursor: number };

/** New navigation truncates the forward branch, while repeated selections are ignored. */
export function visitSession(history: SessionNavigation, id: string): SessionNavigation {
	if (history.entries[history.cursor] === id) return history;
	const entries = [...history.entries.slice(0, history.cursor + 1), id].slice(-100);
	return { entries, cursor: entries.length - 1 };
}

/** A boundary click cannot change history or point to an absent entry. */
export function stepSession(history: SessionNavigation, direction: -1 | 1): SessionNavigation {
	const cursor = history.cursor + direction;
	return cursor >= 0 && cursor < history.entries.length ? { ...history, cursor } : history;
}
