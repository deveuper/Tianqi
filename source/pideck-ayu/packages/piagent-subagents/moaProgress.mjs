/** Project observed official child activity, never synthetic percentage or model output. */
export function moaStepProgress(step, index, runId, roles) {
	const role = roles.find((candidate) => candidate.agent === step?.agent);
	if (!role) return undefined;
	const round = Number(String(step.label ?? "").match(/^第(\d+)轮/)?.[1] ?? 1);
	const phase = ["execution", "audit"].includes(step.phase) ? step.phase : role.kind === "executor" ? "execution" : /复审|(?:^|-)audit$/.test(String(step.label ?? step.workflowKey ?? "")) ? "audit" : role.kind === "decision" ? "decision" : role.kind === "reviewer" ? "review" : "discussion";
	const recent = Array.isArray(step.recentOutput) ? step.recentOutput.filter((value) => typeof value === "string").join("\n").slice(-1000) : "";
	const state = String(step.status ?? "running");
	const error = typeof step.error === "string" ? step.error : "";
	const timeout = /tim(?:e|ed)[ -]?out|timeout|超时|deadline/i.test(error);
	const text = recent || (error ? `${timeout ? "角色请求超时；" : "角色失败；"}${error.slice(0, 1000)}` : `${role.name}：${state === "completed" ? "已完成" : state === "failed" ? "失败" : "正在运行"}`);
	const event = { at: Number.isFinite(step.lastActivityAt) ? step.lastActivityAt : Number.isFinite(step.startedAt) ? step.startedAt : Date.now(), round, phase, role: role.name, agent: role.agent, state, text, childId: `${runId}:${index}` };
	for (const key of ["turnCount", "toolCount", "lastActivityAt", "currentToolStartedAt", "durationMs"]) if (Number.isFinite(step[key]) && step[key] >= 0) event[key] = step[key];
	for (const key of ["currentTool", "currentPath", "activityState"]) if (typeof step[key] === "string" && step[key]) event[key] = step[key];
	if (typeof step.runId === "string") event.childRunId = step.runId;
	return event;
}
