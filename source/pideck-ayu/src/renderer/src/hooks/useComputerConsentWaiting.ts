import { useAtomValue } from "jotai";
import { sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../atoms/session-selectors";
import { isComputerConsentWaiting } from "../utils/computerConsentDisplay";
import { resolveActiveAskRequest } from "../utils/askUi";

export function useComputerConsentWaiting(sessionId: string | undefined, toolName: string, running: boolean): boolean {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId ?? ""));
	const ui = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(sessionId ?? ""));
	return running && isComputerConsentWaiting(toolName, resolveActiveAskRequest(runtime, ui));
}
