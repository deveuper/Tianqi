import { useEffect, useState } from "react";
import type { AgentBackend, ResolvedLaunchDefaults } from "../../../shared/types";
import { desktopApi } from "../desktopApi";

/** Keep the uncreated conversation's read-only defaults current after configuration saves. */
export function useSessionLaunchDefaults(backend: AgentBackend, enabled: boolean): ResolvedLaunchDefaults | undefined {
	const [defaults, setDefaults] = useState<ResolvedLaunchDefaults | undefined>(undefined);
	useEffect(() => {
		if (!enabled) return;
		let sequence = 0;
		let cancelled = false;
		const refresh = () => {
			const request = ++sequence;
			void desktopApi.sessions.resolveLaunchDefaults({ backend }).then(
				(next) => {
					if (!cancelled && request === sequence) setDefaults(next);
				},
				() => {
					if (!cancelled && request === sequence) setDefaults(undefined);
				},
			);
		};
		refresh();
		// IPC also covers saves in another window. The local event follows the
		// configuration page's welcome selection, so the footer rerenders after it.
		const unsubscribe = backend !== "dsh" ? desktopApi.config.onModelsChanged?.(refresh) : undefined;
		if (backend !== "dsh") window.addEventListener("pideck:models-saved", refresh);
		return () => {
			cancelled = true;
			unsubscribe?.();
			window.removeEventListener("pideck:models-saved", refresh);
		};
	}, [backend, enabled]);
	return defaults;
}
