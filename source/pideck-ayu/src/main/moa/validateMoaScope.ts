import type { MoaScope } from "../../shared/types/moa";

export function validateMoaScope(scope: MoaScope, deps: { findProject: (path: string) => { id: string; path?: string } | null | undefined; findSession: (id: string) => { projectId: string } | null | undefined; projectPathForId?: (id: string) => string | undefined }): MoaScope {
	if (!scope || typeof scope !== "object" || Array.isArray(scope) || Object.keys(scope).some((key) => key !== "projectPath" && key !== "sessionId")) throw new Error("MoA 作用域无效。");
	for (const value of [scope.projectPath, scope.sessionId]) if (value !== undefined && (typeof value !== "string" || !value.trim() || value.length > 4096 || /[\u0000-\u001f]/.test(value))) throw new Error("MoA 作用域无效。");
	const project = scope.projectPath ? deps.findProject(scope.projectPath) : undefined;
	if (scope.projectPath && !project) throw new Error("MoA 项目未登记，请重新选择当前项目。");
	const session = scope.sessionId ? deps.findSession(scope.sessionId) : undefined;
	if (scope.sessionId && !session) throw new Error("MoA 会话不存在，请重新打开当前会话。");
	if (session && project && session.projectId !== project.id) throw new Error("MoA 会话不属于指定项目。");
	return { ...(scope.sessionId ? { sessionId: scope.sessionId } : {}), ...(scope.projectPath || session ? { projectPath: project?.path ?? scope.projectPath ?? deps.projectPathForId?.(session!.projectId) } : {}) };
}
