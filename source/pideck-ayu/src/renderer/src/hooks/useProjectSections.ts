import { useCallback, useEffect, useRef, useState } from "react";
import { useStore } from "jotai";
import type { ProjectSection } from "../../../shared/types";
import { desktopApi } from "../desktopApi";
import { showNotice } from "../utils/notice";
import { sessionRecordByIdAtomFamily, upsertSessionAtom } from "../atoms";

/** Sidebar owns section edits; project updates use the existing projects:changed broadcast. */
export function useProjectSections() {
	const [sections, setSections] = useState<ProjectSection[]>([]);
	const [editing, setEditing] = useState<{ id?: string; name: string; target?: { kind: "project" | "session"; id: string } }>();
	const [saving, setSaving] = useState(false);
	const revision = useRef(0);
	const store = useStore();
	useEffect(() => {
		let disposed = false;
		const refresh = () => {
			const current = ++revision.current;
			void Promise.all([desktopApi.projects.listSections(), desktopApi.projects.listSectionSessions()])
				.then(([items, records]) => {
					if (disposed || current !== revision.current) return;
					setSections(items);
					for (const record of records) {
						const cached = store.get(sessionRecordByIdAtomFamily(record.id));
						if (!cached || cached.updatedAt < record.updatedAt) store.set(upsertSessionAtom, record);
					}
				})
				.catch((error) => showNotice(String(error)));
		};
		refresh();
		const unsubscribe = desktopApi.projects.onChanged(refresh);
		const unsubscribeCatalog = desktopApi.sessions.onCatalogRefreshed(refresh);
		return () => {
			disposed = true;
			unsubscribe();
			unsubscribeCatalog();
		};
	}, [store]);
	const save = useCallback(
		async (name: string) => {
			if (saving) return;
			setSaving(true);
			try {
				let saved = await desktopApi.projects.saveSection(name, editing?.id);
				setSections(saved);
				const destination = editing?.id ?? saved.find((section) => !sections.some((existing) => existing.id === section.id))?.id;
				if (editing?.target && destination) {
					// If moving fails, retry the same created section instead of creating a duplicate.
					setEditing({ ...editing, id: destination, name });
					if (editing.target.kind === "project") await desktopApi.projects.moveToSection(editing.target.id, destination);
					else saved = await desktopApi.projects.moveSessionToSection(editing.target.id, destination);
					setSections(saved);
				}
				setEditing(undefined);
			} catch (error) {
				showNotice(String(error));
			} finally {
				setSaving(false);
			}
		},
		[editing, sections, saving],
	);
	const move = useCallback(async (projectId: string, sectionId?: string) => {
		try {
			await desktopApi.projects.moveToSection(projectId, sectionId);
		} catch (error) {
			showNotice(String(error));
		}
	}, []);
	const moveSession = useCallback(async (sessionId: string, sectionId?: string) => {
		try {
			setSections(await desktopApi.projects.moveSessionToSection(sessionId, sectionId));
		} catch (error) {
			showNotice(String(error));
		}
	}, []);
	const createAndMove = (kind: "project" | "session", id: string) => setEditing({ name: "", target: { kind, id } });
	return { sections, editing, saving, setEditing, save, move, moveSession, createAndMove };
}
