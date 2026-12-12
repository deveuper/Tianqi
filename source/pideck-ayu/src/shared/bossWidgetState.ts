import type { BossProvider, BossUsage, BossWidgetActivity, BossWidgetGroup, BossWidgetState } from "./types/boss";

export const BOSS_STATE_WIDGET = "piagent-boss-state";
export const BOSS_GROUP_NAME = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const BOSS_PARTICIPANT = /^(?:codex|claude|dsh|zcode)(?:\/[a-z0-9][a-z0-9_-]{0,31})?$/;
const RUN_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const TOOL_NAME = /^[a-z0-9_][a-z0-9_.:-]{0,79}$/i;

function isObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isParticipant(value: unknown): value is string {
	return typeof value === "string" && BOSS_PARTICIPANT.test(value);
}

function isProvider(value: unknown): value is BossProvider {
	return value === "codex" || value === "claude" || value === "dsh" || value === "zcode";
}

function isPhase(value: unknown): value is BossWidgetActivity["phase"] {
	return value === "starting" || value === "running" || value === "cancelling" || value === "completed" || value === "cancelled" || value === "failed";
}

function parseActivity(value: unknown): BossWidgetActivity | undefined {
	if (!isObject(value)) return undefined;
	const { id, participant, from, startedAt, phase, step, tool } = value;
	if (
		(id !== undefined && (typeof id !== "string" || !RUN_ID.test(id))) ||
		!isParticipant(participant) ||
		(from !== undefined && from !== "moa" && !isParticipant(from)) ||
		!isNonnegativeInteger(startedAt) ||
		!isPhase(phase) ||
		(step !== undefined && step !== "responding" && step !== "tool") ||
		(tool !== undefined && (typeof tool !== "string" || !TOOL_NAME.test(tool)))
	)
		return undefined;
	return { id, participant, from, startedAt, phase, step, tool };
}

/** Accept only the bounded public metadata from the first widget line. */
export function parseBossWidgetState(lines: readonly string[] | undefined): BossWidgetState | undefined {
	const line = lines?.[0];
	if (typeof line !== "string" || !line.length || line.length > 16_384) return undefined;
	try {
		const value: unknown = JSON.parse(line);
		if (!isObject(value) || value.v !== 1 || typeof value.enabled !== "boolean" || !isNonnegativeInteger(value.bytes)) return undefined;
		if (!Array.isArray(value.groups) || value.groups.length > 32) return undefined;
		const groups: BossWidgetGroup[] = [];
		const seen = new Set<string>();
		for (const entry of value.groups) {
			if (!isObject(entry)) return undefined;
			const { name, at, resumable, excerpt } = entry;
			if (!isParticipant(name) || seen.has(name) || !isNonnegativeInteger(at) || typeof resumable !== "boolean" || typeof excerpt !== "boolean") return undefined;
			seen.add(name);
			const { usage, usageScope } = entry;
			const counters: BossUsage = {};
			if (isObject(usage) && (usageScope === "turn" || usageScope === "native-session")) {
				for (const key of ["input", "output", "cacheRead", "cacheWrite"] as const) {
					if (isNonnegativeInteger(usage[key])) counters[key] = usage[key];
				}
				if (Object.keys(counters).length) {
					groups.push({ name, at, resumable, excerpt, usage: counters, usageScope });
					continue;
				}
			}
			groups.push({ name, at, resumable, excerpt });
		}
		const profiles = value.nativeProfiles;
		if (profiles !== undefined && (!Array.isArray(profiles) || profiles.length > 4 || !profiles.every(isProvider))) return undefined;
		const activity = parseActivity(value.activity);
		if (value.activity !== undefined && !activity) return undefined;
		return { v: 1, enabled: value.enabled, bytes: value.bytes, groups, nativeProfiles: profiles, activity };
	} catch {
		return undefined;
	}
}

/** Renderer atoms supply the session owner. A previous runtime's UI is ignored. */
export function resolveSessionBossState(runtime: { agentId?: string; runtimeGeneration: number; status: string; backend?: string } | undefined, ui: { agentId: string; runtimeGeneration: number; widgets: Record<string, string[]> } | undefined): BossWidgetState | undefined {
	if (!runtime?.agentId || runtime.agentId !== ui?.agentId || runtime.runtimeGeneration !== ui.runtimeGeneration) return undefined;
	if ((runtime.status !== "idle" && runtime.status !== "running") || (runtime.backend !== undefined && runtime.backend !== "pi")) return undefined;
	return parseBossWidgetState(ui.widgets[BOSS_STATE_WIDGET]);
}

/** The desktop only targets active runs for which Pi supplied a unique ID. */
export function bossCancellationCommand(activity?: BossWidgetActivity): string | undefined {
	if (activity?.id && RUN_ID.test(activity.id) && (activity.phase === "starting" || activity.phase === "running")) return `/boss cancel ${activity.id}`;
	return undefined;
}
