import type { AgentRunItem, RenderMessage } from "../../app/AppUtils";

function hasLiveEvidence(run: AgentRunItem): boolean {
	for (let index = run.items.length - 1; index >= 0; index -= 1) {
		const item = run.items[index];
		if (item.kind === "tool-group" && item.messages.some((message) => message.meta?.status === "running")) return true;
		if (item.kind === "thinking-group" || item.kind === "message") {
			// Thinking-only assistants are grouped separately, but their terminal
			// boundary still settles older unfinished tools. Inspect newest first.
			const messages = item.kind === "thinking-group" ? item.messages : [item.message];
			for (let messageIndex = messages.length - 1; messageIndex >= 0; messageIndex -= 1) {
				const message = messages[messageIndex];
				if (message.role !== "assistant") continue;
				if (message.stopReason === "pending") return true;
				if (["stop", "aborted", "error", "length"].includes(message.stopReason ?? "")) return false;
			}
		}
	}
	return false;
}

/** Identify the active rendered run without tying it to a slice index. */
export function selectLiveRunId(items: readonly RenderMessage[], isTurnRunning: boolean): string | undefined {
	if (!isTurnRunning) return undefined;
	const tail = items.at(-1);
	if (tail?.kind === "agent-run") return tail.id;
	// Busy-send bubbles can follow the work they steer or queue behind. Their
	// position does not settle that work. Require current unfinished rows, and
	// stop at an ordinary prompt/error so a later turn cannot revive old history.
	for (let index = items.length - 1; index >= 0; index -= 1) {
		const item = items[index];
		if (item.kind === "agent-run") return hasLiveEvidence(item) ? item.id : undefined;
		if (item.kind !== "message") return undefined;
		if (item.message.role === "system") continue;
		const behavior = item.message.meta?.streamingBehavior;
		if (item.message.role === "user" && (behavior === "steer" || behavior === "followUp")) continue;
		return undefined;
	}
	return undefined;
}
