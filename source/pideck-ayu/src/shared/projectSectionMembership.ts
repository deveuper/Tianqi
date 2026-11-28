import type { ProjectSection } from "./types/project";

export const PROJECT_SECTION_DRAG_MIME = "application/x-piagent-project";

export type SectionSessionRecord = { id: string; filePath?: string; parentSessionId?: string; parentSessionPath?: string };

/** Explicit chat membership wins; descendants follow their nearest assigned parent. */
export function sectionSessionAssignments(sections: readonly ProjectSection[], records: readonly SectionSessionRecord[]): Map<string, string> {
	const direct = new Map(sections.flatMap((section) => (section.sessionIds ?? []).map((id) => [id, section.id] as const)));
	const excluded = new Map<string, Set<string>>();
	for (const section of sections) {
		for (const id of section.excludedSessionIds ?? []) {
			const blocked = excluded.get(id) ?? new Set<string>();
			blocked.add(section.id);
			excluded.set(id, blocked);
		}
	}
	const byId = new Map(records.map((record) => [record.id, record]));
	const pathKey = (value: string) => value.replaceAll("\\", "/").toLowerCase();
	const byPath = new Map(records.filter((record) => record.filePath).map((record) => [pathKey(record.filePath!), record.id]));
	const result = new Map<string, string>();
	for (const record of records) {
		let current: string | undefined = record.id;
		const seen = new Set<string>();
		const blockedSections = new Set<string>();
		while (current && !seen.has(current)) {
			seen.add(current);
			const section = direct.get(current);
			if (section) {
				if (!blockedSections.has(section)) result.set(record.id, section);
				break;
			}
			for (const id of excluded.get(current) ?? []) blockedSections.add(id);
			const parent = byId.get(current);
			current = parent?.parentSessionId ?? (parent?.parentSessionPath ? byPath.get(pathKey(parent.parentSessionPath)) : undefined);
		}
	}
	return result;
}
