import { collectDisplayedSessionIds, type ProjectAgentSessionDisplay } from "../../agentListDisplay";
import type { AgentTab } from "../../../../shared/types";

/** Reveal at most one extra parent row, without expanding every older conversation. */
export function revealSelectedSidebarChild(display: ProjectAgentSessionDisplay, selectedSessionId: string | undefined, resolveAgentSessionId: (agent: AgentTab) => string | undefined): ProjectAgentSessionDisplay {
	if (!selectedSessionId || collectDisplayedSessionIds(display.visibleChildren, resolveAgentSessionId).has(selectedSessionId)) return display;
	const selected = display.children.find((child) => collectDisplayedSessionIds([child], resolveAgentSessionId).has(selectedSessionId));
	if (!selected) return display;
	const visibleChildren = [...display.visibleChildren, selected];
	return { ...display, visibleChildren, hiddenChildCount: Math.max(0, display.children.length - visibleChildren.length) };
}
