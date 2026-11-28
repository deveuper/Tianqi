import { useEffect, useRef, useState } from "react";
import { stepSession, visitSession, type SessionNavigation } from "../utils/sessionNavigation";

/** Keep window navigation separate from editor undo and from the session runtime. */
export function useSessionNavigation(sessionId: string | undefined, navigate: ((id: string) => void) | undefined) {
	const [history, setHistory] = useState<SessionNavigation>({ entries: [], cursor: -1 });
	const pendingId = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!sessionId) return;
		if (pendingId.current === sessionId) {
			pendingId.current = undefined;
			return;
		}
		pendingId.current = undefined;
		setHistory((previous) => visitSession(previous, sessionId));
	}, [sessionId]);
	const step = (direction: -1 | 1) => {
		const next = stepSession(history, direction);
		if (next === history || !navigate) return;
		pendingId.current = next.entries[next.cursor];
		setHistory(next);
		navigate(pendingId.current);
	};
	return { back: () => step(-1), forward: () => step(1), canBack: Boolean(navigate && history.cursor > 0), canForward: Boolean(navigate && history.cursor < history.entries.length - 1) };
}
