import { atom } from "jotai";
import { isMoaRunActive, MOA_STATE_WIDGET, parseMoaRunSnapshot } from "../../../shared/moaRunState";
import { parsePiGoalWidget } from "../composerBehavior";
import { sessionRecordsAtom, sessionRuntimeByIdAtom, sessionRuntimeUiByIdAtom } from "./session-atoms";

/** Both the updater and settings controls defer package changes while any task works. */
export const workingAgentsAtom = atom((get) => {
	const runtimes = get(sessionRuntimeByIdAtom);
	const runtimeUi = get(sessionRuntimeUiByIdAtom);
	const records = get(sessionRecordsAtom);
	return Object.entries(runtimes).some(([sessionId, runtime]) => {
		if (runtime.status === "starting" || runtime.status === "running") return true;
		if (runtime.status !== "idle" || !runtime.agentId) return false;
		// A continuing goal remains active between model turns and scheduled waits.
		if (runtime.state?.goal?.phase === "active") return true;
		const ui = runtimeUi[sessionId];
		if (!ui || ui.agentId !== runtime.agentId || ui.runtimeGeneration !== runtime.runtimeGeneration) return false;
		if (parsePiGoalWidget(ui.widgets["pi-deck-goal"])?.phase === "active") return true;
		// Slash-command background jobs do not own the parent's model turn.
		const moa = parseMoaRunSnapshot(ui.widgets[MOA_STATE_WIDGET]);
		const filePath = records[sessionId]?.filePath ?? runtime.sessionPath;
		const sameFile = !filePath || !moa?.sessionFile || filePath.replaceAll("\\", "/").toLowerCase() === moa.sessionFile.replaceAll("\\", "/").toLowerCase();
		if (sameFile && isMoaRunActive(moa)) return true;
		const snapshot = ui.widgets["piagent-app-snapshot-status"]?.[0];
		if (!snapshot || snapshot.length > 100_000) return false;
		try {
			const phase = JSON.parse(snapshot)?.phase;
			return phase === "capturing" || phase === "cancelling";
		} catch {
			return false;
		}
	});
});

export type ComputerPluginUpdateStatus = { phase: "idle" | "checking" | "updating"; revision: number; error?: string };
export const computerPluginUpdateStatusAtom = atom<ComputerPluginUpdateStatus>({ phase: "idle", revision: 0 });
