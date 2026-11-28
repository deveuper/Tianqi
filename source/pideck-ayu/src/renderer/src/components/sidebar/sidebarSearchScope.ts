import type { Project } from "../../../../shared/types";
export type SidebarSearchScope = "all" | "current-project" | "project-name";

export function projectIsInSearchScope(project: Pick<Project, "id" | "worktreeParentId">, scope: SidebarSearchScope, currentProjectId: string | undefined, projects: readonly Pick<Project, "id" | "worktreeParentId">[]): boolean {
	if (scope !== "current-project") return true;
	if (!currentProjectId) return false;
	const current = projects.find((candidate) => candidate.id === currentProjectId);
	const rootId = current?.worktreeParentId ?? currentProjectId;
	return project.id === rootId || project.worktreeParentId === rootId;
}

export function sidebarKeywordMatches(value: string, query: string): boolean {
	const haystack = value.normalize("NFKC").toLocaleLowerCase();
	return query
		.normalize("NFKC")
		.toLocaleLowerCase()
		.trim()
		.split(/\s+/)
		.every((word) => haystack.includes(word));
}
