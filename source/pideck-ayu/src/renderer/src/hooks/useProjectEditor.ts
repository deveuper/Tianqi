import { useEffect, useRef, useState } from "react";
import type { Project } from "../../../shared/types/project";
import { desktopApi } from "../desktopApi";

/** A cancelled creation never writes a project or resets existing settings. */
export function useProjectEditor() {
	const [draft, setDraft] = useState<Pick<Project, "name" | "path" | "environment">>();
	const resolveRef = useRef<((project: Project | null) => void) | undefined>(undefined);
	const choosing = useRef(false);
	useEffect(() => () => { resolveRef.current?.(null); resolveRef.current = undefined; }, []);
	const create = async (): Promise<Project | null> => {
		if (resolveRef.current || choosing.current) return null;
		choosing.current = true;
		const selected = await desktopApi.projects.chooseFolder().finally(() => { choosing.current = false; });
		if (!selected) return null;
		const name = selected.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || selected.path;
		return new Promise((resolve) => { resolveRef.current = resolve; setDraft({ name, ...selected }); });
	};
	const finish = (project: Project | null) => {
		const resolve = resolveRef.current;
		resolveRef.current = undefined;
		setDraft(undefined);
		resolve?.(project);
	};
	return { draft, create, finish };
}
