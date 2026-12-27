import type { Project, SessionRecord } from "../../../shared/types";
import { resolveCompactUsagePercent } from "../../../shared/compactFeedback";
import type { SessionRuntimeUiState, SessionRuntimeViewState } from "../atoms/session-atoms";
import { isLiveRuntimeStatus } from "./sessionCommands";

export function pendingSessionRequests(runtime?: SessionRuntimeViewState, ui?: SessionRuntimeUiState): number {
	if (!runtime?.agentId || !isLiveRuntimeStatus(runtime.status) || runtime.agentId !== ui?.agentId || runtime.runtimeGeneration !== ui.runtimeGeneration) return 0;
	return Object.values(ui.requests).filter((item) => item.status === "pending").length;
}

/** 只读投影。仅打开面板时读取本会话的快照，不启动内核或读取历史消息。 */
export function sessionOverview(session: SessionRecord, project: Project | undefined, runtime: SessionRuntimeViewState | undefined, local: boolean) {
	const live = runtime?.agentId && isLiveRuntimeStatus(runtime.status) && (!runtime.projectId || runtime.projectId === session.projectId) ? runtime : undefined;
	const state = live?.state;
	const model = state?.modelName || state?.modelId;
	const percent = resolveCompactUsagePercent(state);
	const workspace = session.workspace ?? (project?.id === session.projectId ? project : undefined);
	const path = local ? live?.cwd || session.workspace?.path || session.projectPath || workspace?.path : undefined;
	const references = local ? [...new Set(workspace?.referenceFolders?.filter((name) => name && name !== path))] : [];
	const todos = state?.todos;
	return {
		path,
		references,
		sessionFile: local && !session.noSession && !live?.noSession ? live?.sessionPath || session.filePath : undefined,
		model: model || session.model?.modelName || session.model?.modelId,
		provider: model ? state?.provider : session.model?.provider,
		context: percent != null && Number.isFinite(percent) && percent >= 0 ? Math.round(percent) : undefined,
		tool: state?.isExecutingTool ? state.executingToolName : undefined,
		todo: todos?.length ? { done: todos.filter((item) => item.status === "completed").length, total: todos.length } : undefined,
	};
}
