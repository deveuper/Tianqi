/** Ignore successive presses while focus is transferring to the next close target. */
export function createCloseShortcutGate() {
	let lastPress = -Infinity;
	return (now: number) => {
		const accepted = now - lastPress >= 350;
		lastPress = now;
		return accepted;
	};
}

/** Chromium returns focus to body when the user clicks an unfocusable pane. */
export function resolveCloseScope(active: Element | null, pointed: Element | null, body: Element): HTMLElement | null {
	const target = active && active !== body ? active : pointed;
	return target?.isConnected ? target.closest<HTMLElement>("[data-close-scope]") : null;
}

export const localCloseActions = new WeakMap<Element, (id?: string) => void>();
