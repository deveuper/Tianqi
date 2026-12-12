import { useAtomValue } from "jotai";
import { useMemo } from "react";
import { bossCancellationCommand, resolveSessionBossState } from "../../../shared/bossWidgetState";
import { sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../atoms";

/** Read Boss metadata from the current session's Pi runtime UI. */
export function useSessionBoss(sessionId: string) {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const ui = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(sessionId));
	const snapshot = useMemo(() => resolveSessionBossState(runtime, ui), [runtime, ui]);
	const command = bossCancellationCommand(snapshot?.activity);
	const cancel = command && runtime?.agentId ? { command, expectedRuntime: { agentId: runtime.agentId, runtimeGeneration: runtime.runtimeGeneration } } : undefined;
	const scope = snapshot && runtime ? `${runtime.agentId}:${runtime.runtimeGeneration}` : undefined;
	return { snapshot, cancel, scope };
}
