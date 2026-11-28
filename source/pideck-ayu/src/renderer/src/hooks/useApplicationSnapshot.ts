import { useCallback, useRef, useState } from "react";
import { useAtomValue, useStore } from "jotai";
import { bindSessionRuntimeAtom, sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../atoms";
import { desktopApi } from "../desktopApi";
import { getI18nLocale } from "../i18n";
import { isLiveRuntimeStatus, requireSessionCommand, toSessionRuntimeTarget } from "../utils/sessionCommands";

/** Snapshot commands bypass normal sending locks, goal transforms, draft and attachments. */
export function useApplicationSnapshot(sessionId: string, ensureSessionId?: (sessionId: string) => Promise<string>) {
	const store = useStore();
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const runtimeUi = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(sessionId));
	const [pending, setPending] = useState<"capture" | "cancel">();
	const request = useRef<{ id: number; action: "capture" | "cancel" } | undefined>(undefined);
	const sequence = useRef(0);
	let phase: string | undefined;
	if (runtime?.agentId && isLiveRuntimeStatus(runtime.status) && runtimeUi?.agentId === runtime.agentId && runtimeUi?.runtimeGeneration === runtime.runtimeGeneration) {
		try {
			phase = JSON.parse(runtimeUi?.widgets["piagent-app-snapshot-status"]?.[0] ?? "null")?.phase;
		} catch {
			/* A malformed extension widget never locks chat. */
		}
	}
	const running = pending === "capture" || phase === "capturing" || phase === "cancelling";
	const run = useCallback(
		async (action: "capture" | "cancel" = "capture") => {
			if (request.current && (action === "capture" || request.current.action === "cancel")) return;
			const owner = ++sequence.current;
			request.current = { id: owner, action };
			setPending(action);
			try {
				const id = action === "capture" && ensureSessionId ? await ensureSessionId(sessionId) : sessionId;
				const live = store.get(sessionRuntimeBySessionIdAtomFamily(id));
				let target = toSessionRuntimeTarget(id, live);
				if (!target && action === "cancel") return;
				if (!target) {
					const activated = requireSessionCommand(await desktopApi.sessions.activateRuntime(id));
					target = activated;
					store.set(bindSessionRuntimeAtom, { ...activated });
				}
				const commands = requireSessionCommand(await desktopApi.sessions.listRuntimeCommands(target)).value;
				if (owner !== sequence.current) return;
				if (!commands.some((command) => command.name === "app-snapshot" && command.source === "extension")) throw new Error(getI18nLocale() === "zh-CN" ? "当前 Agent 未加载应用快照扩展，请在扩展商店更新后重启 Agent。" : "App snapshot is not loaded in this Agent. Update the extension and restart the Agent.");
				const result = await desktopApi.sessions.sendPrompt({ sessionId: id, requestId: crypto.randomUUID(), message: action === "cancel" ? "/app-snapshot cancel" : "/app-snapshot", requiredExtensionCommand: "app-snapshot" });
				if (!result.accepted) throw new Error(result.error);
			} finally {
				if (owner === sequence.current) {
					request.current = undefined;
					setPending(undefined);
				}
			}
		},
		[sessionId, ensureSessionId, store],
	);
	return { running, cancelling: pending === "cancel" || phase === "cancelling", run, cancel: () => run("cancel") };
}
