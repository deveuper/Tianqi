import { useAtomValue } from "jotai";
import { useEffect, useMemo, useState } from "react";
import { isMoaRunActive, MOA_STATE_WIDGET, parseMoaRunSnapshot, type MoaRunSnapshot } from "../../../shared/moaRunState";
import { sessionRecordByIdAtomFamily, sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../atoms";
import { isLiveRuntimeStatus } from "../utils/sessionCommands";
import { desktopApi } from "../desktopApi";

export function useSessionMoa(sessionId: string) {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const ui = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(sessionId));
	const record = useAtomValue(sessionRecordByIdAtomFamily(sessionId));
	const widget = useMemo(() => parseMoaRunSnapshot(ui?.widgets[MOA_STATE_WIDGET]), [ui?.widgets]);
	const [restored, setRestored] = useState<{ sessionId: string; filePath: string; revision: number; snapshot: MoaRunSnapshot | undefined }>();
	const sameFile = !record?.filePath || !widget?.sessionFile || record.filePath.replaceAll("\\", "/").toLowerCase() === widget.sessionFile.replaceAll("\\", "/").toLowerCase();
	const bound = sameFile && !!runtime?.agentId && runtime.agentId === ui?.agentId && runtime.runtimeGeneration === ui.runtimeGeneration && isLiveRuntimeStatus(runtime.status);
	const filePath = record?.filePath;
	const revision = record?.updatedAt ?? 0;
	useEffect(() => {
		if (!filePath || (bound && widget && !widget.historical)) return;
		let cancelled = false;
		void desktopApi.sessions.readRecordMessagePage(sessionId, undefined, 1, { moaSnapshotOnly: true }).then((page) => {
			if (cancelled) return;
			const parsed = page.moaSnapshot && parseMoaRunSnapshot([JSON.stringify(page.moaSnapshot)]);
			setRestored({ sessionId, filePath, revision, snapshot: parsed ? { ...parsed, historical: true } : undefined });
		}).catch(() => { if (!cancelled) setRestored({ sessionId, filePath, revision, snapshot: undefined }); });
		return () => { cancelled = true; };
	}, [sessionId, filePath, revision, bound, widget]);
	const disk = restored?.sessionId === sessionId && restored.filePath === filePath && restored.revision === revision ? restored.snapshot : undefined;
	const currentWidget = sameFile ? widget : undefined;
	const snapshot = bound && currentWidget && !currentWidget.historical ? currentWidget : disk && (!currentWidget || disk.updatedAt >= currentWidget.updatedAt) ? disk : currentWidget;
	return { snapshot, active: bound && snapshot === widget && isMoaRunActive(snapshot), historical: !!snapshot && (snapshot.historical || !bound || snapshot !== widget) };
}
