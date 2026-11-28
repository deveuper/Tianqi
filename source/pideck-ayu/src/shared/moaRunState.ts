export const MOA_STATE_WIDGET = "piagent-moa-state";
export type MoaRunPhase = "preparation" | "discussion" | "review" | "decision" | "execution" | "audit" | "finished";
export type MoaRunRole = { agent: string; name: string; model: string; kind: "proposal" | "reviewer" | "decision" | "executor" };
export type MoaRunEvent = { at: number; round: number; phase: MoaRunPhase; role: string; state: string; text: string; childId?: string; childSessionPath?: string; agent?: string; childRunId?: string; turnCount?: number; toolCount?: number; lastActivityAt?: number; currentTool?: string; currentToolStartedAt?: number; currentPath?: string; activityState?: string; durationMs?: number; resultStatus?: string };
export type MoaRunSnapshot = {
	v: 1;
	piSessionId: string;
	sessionFile?: string;
	runtimeInstance: string;
	runId: string;
	task: string;
	status: "starting" | "running" | "pausing" | "paused" | "resuming" | "stopping" | "completed" | "stopped" | "failed" | "interrupted" | "unconfirmed";
	historical: boolean;
	implement: boolean;
	round: number;
	rounds: number;
	phase: MoaRunPhase;
	roles: MoaRunRole[];
	events: MoaRunEvent[];
	results: string[];
	updatedAt: number;
};

export function parseMoaRunSnapshot(lines: readonly string[] | undefined): MoaRunSnapshot | undefined {
	if (!lines?.[0] || lines[0].length > 500_000) return undefined;
	try {
		const value = JSON.parse(lines[0]) as MoaRunSnapshot;
		if (
			value?.v !== 1 ||
			typeof value.piSessionId !== "string" ||
			(value.sessionFile !== undefined && typeof value.sessionFile !== "string") ||
			typeof value.runtimeInstance !== "string" ||
			typeof value.runId !== "string" ||
			typeof value.task !== "string" ||
			!["starting", "running", "pausing", "paused", "resuming", "stopping", "completed", "stopped", "failed", "interrupted", "unconfirmed"].includes(value.status) ||
			typeof value.historical !== "boolean" ||
			typeof value.implement !== "boolean" ||
			!["preparation", "discussion", "review", "decision", "execution", "audit", "finished"].includes(value.phase) ||
			!Number.isSafeInteger(value.round) ||
			value.round < 0 ||
			!Number.isSafeInteger(value.rounds) ||
			(value.rounds !== -1 && value.rounds < 1) ||
			!Number.isFinite(value.updatedAt) ||
			!Array.isArray(value.roles) ||
			!Array.isArray(value.events) ||
			!Array.isArray(value.results)
		)
			return undefined;
		if (
			value.roles.some((role) => !role || typeof role.agent !== "string" || typeof role.name !== "string" || typeof role.model !== "string" || !["proposal", "reviewer", "decision", "executor"].includes(role.kind)) ||
			value.events.some((event) => !event || !Number.isFinite(event.at) || !Number.isSafeInteger(event.round) || !["preparation", "discussion", "review", "decision", "execution", "audit", "finished"].includes(event.phase) || [event.role, event.state, event.text].some((text) => typeof text !== "string")
				|| [event.childId, event.childSessionPath, event.agent, event.childRunId, event.currentTool, event.currentPath, event.activityState, event.resultStatus].some((text) => text !== undefined && typeof text !== "string")
				|| [event.turnCount, event.toolCount, event.lastActivityAt, event.currentToolStartedAt, event.durationMs].some((number) => number !== undefined && (!Number.isFinite(number) || number < 0))) ||
			value.results.some((result) => typeof result !== "string")
		)
			return undefined;
		return value;
	} catch {
		return undefined;
	}
}

export function isMoaRunActive(snapshot: MoaRunSnapshot | undefined): boolean {
	return !!snapshot && !snapshot.historical && ["starting", "running", "pausing", "resuming", "stopping"].includes(snapshot.status);
}
