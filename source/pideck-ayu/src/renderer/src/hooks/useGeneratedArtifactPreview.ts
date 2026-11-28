import { useEffect, useRef } from "react";
import type { ChatMessage, ProjectFileAccessScope } from "../../../shared/types";
import { getWrittenArtifactPath } from "../utils/sessionArtifacts";

/** Only newly completed writes in the visible session open a preview; loading history never does. */
export function useGeneratedArtifactPreview(input: { sessionId?: string; projectId?: string; baseDir?: string; projectRoot?: string; messages: readonly ChatMessage[]; preview: (path: string, scope?: ProjectFileAccessScope) => boolean }) {
	const owner = useRef("");
	const observedSince = useRef(Date.now());
	const seen = useRef(new Set<string>());
	const running = useRef(new Set<string>());
	useEffect(() => {
		const key = `${input.projectId ?? ""}:${input.sessionId ?? ""}`;
		const toolKey = (message: ChatMessage) => `${message.agentId}:${String(message.meta?.toolCallId ?? message.id)}`;
		if (owner.current !== key) {
			owner.current = key;
			observedSince.current = Date.now();
			seen.current = new Set(input.messages.filter((message) => message.role === "tool" && message.meta?.status !== "running").map(toolKey));
			running.current = new Set(input.messages.filter((message) => message.role === "tool" && message.meta?.status === "running").map(toolKey));
			return;
		}
		if (!input.projectId || !input.sessionId) return;
		let latest: string | undefined;
		for (const message of input.messages) {
			if (message.role !== "tool") continue;
			const identity = toolKey(message);
			if (message.meta?.status === "running") {
				running.current.add(identity);
				continue;
			}
			if (message.meta?.status !== "done" || seen.current.has(identity)) continue;
			seen.current.add(identity);
			// Restored history may have new agent/message ids and a Date.now fallback
			// timestamp. Only observed execution or an explicit recent tool start proves
			// this is a new write; hydration must not replace a user's active annotation.
			const wasRunning = running.current.delete(identity);
			const startedAt = message.meta?.startedAt;
			if (!wasRunning && !(typeof startedAt === "number" && Number.isFinite(startedAt) && startedAt >= observedSince.current)) continue;
			const resolved = getWrittenArtifactPath(message, input.baseDir, input.projectRoot);
			if (resolved) latest = resolved;
		}
		if (seen.current.size > 1024) seen.current = new Set([...seen.current].slice(-512));
		if (running.current.size > 1024) running.current = new Set([...running.current].slice(-512));
		if (latest) input.preview(latest, { projectId: input.projectId, sessionId: input.sessionId });
	}, [input.sessionId, input.projectId, input.baseDir, input.projectRoot, input.messages, input.preview]);
}
