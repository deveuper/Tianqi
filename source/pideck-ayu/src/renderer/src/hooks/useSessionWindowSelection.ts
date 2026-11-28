import { useEffect, useRef } from "react";
import type { Project } from "../../../shared/types";
import { showNotice } from "../utils/notice";

/** Select the requested stable catalog id once; keep later user navigation independent. */
export function useSessionWindowSelection(options: { ready: boolean; projects: readonly Project[]; open: (projectId: string, sessionId: string) => Promise<string | undefined>; register: (projectId: string, sessionId: string) => void }) {
	const selected = useRef(false);
	useEffect(() => {
		if (selected.current || !options.ready) return;
		const params = new URLSearchParams(window.location.search);
		const sessionId = params.get("sessionWindow");
		const projectId = params.get("projectId");
		if (!sessionId || !projectId || !options.projects.some((project) => project.id === projectId)) return;
		selected.current = true;
		void options
			.open(projectId, sessionId)
			.then((id) => {
				if (id) options.register(projectId, id);
			})
			.catch((error) => showNotice(String(error)));
	}, [options.ready, options.projects, options.open, options.register]);
}
