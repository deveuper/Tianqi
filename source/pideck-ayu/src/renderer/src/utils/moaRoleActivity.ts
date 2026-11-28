import { isMoaRunActive, type MoaRunEvent, type MoaRunRole, type MoaRunSnapshot } from "../../../shared/moaRunState";

export function moaEventRole(snapshot: MoaRunSnapshot, event: MoaRunEvent): MoaRunRole | undefined {
	if (event.agent) return snapshot.roles.find((role) => role.agent === event.agent);
	const exact = snapshot.roles.find((role) => role.agent === event.role);
	if (exact) return exact;
	const named = snapshot.roles.filter((role) => role.name === event.role);
	return named.length === 1 ? named[0] : undefined;
}

export function moaRoleActivity(snapshot: MoaRunSnapshot, role: MoaRunRole, historical: boolean, now: number) {
	const event = snapshot.events.findLast((item) => moaEventRole(snapshot, item)?.agent === role.agent);
	const status = event?.resultStatus ?? (event?.state === "output" ? (snapshot.events.findLast((item) => item.state !== "output" && item.round === event.round && item.childId === event.childId && moaEventRole(snapshot, item)?.agent === role.agent)?.state ?? event.activityState ?? event.state) : event?.state);
	const running = !!event && ["started", "running", "progress"].includes(event.state) && event.round === snapshot.round;
	const active = !historical && isMoaRunActive(snapshot) && running;
	const stale = active && now - (event.lastActivityAt ?? event.at) > 30_000;
	const state = running && snapshot.status === "paused" ? "pausedRole" : active ? "runningRole" : status === "failed" || status === "error" ? "roleFailed" : status === "stopped" || status === "aborted" ? "stoppedRole" : event && !running ? "roleDone" : "waiting";
	return { event, active: active && !stale, stale, state } as const;
}
