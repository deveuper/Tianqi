import { isLiveRuntimeStatus } from "./sessionCommands";

/** A retained widget or historical record is not proof of a running child. */
export function activeSessionSubagents<T extends { status: string }>(entries: T[], runtime: { agentId?: string; runtimeGeneration?: number; status?: string } | undefined, ui: { agentId?: string; runtimeGeneration?: number } | undefined): T[] {
	if (!runtime?.agentId || !isLiveRuntimeStatus(runtime.status) || runtime.agentId !== ui?.agentId || runtime.runtimeGeneration !== ui?.runtimeGeneration) return [];
	return entries.filter((entry) => entry.status === "running" || entry.status === "queued");
}
