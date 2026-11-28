import type { AgentBackend } from "./types";

/** This PiAgent distribution uses Pi; DSH remains an upstream reference. */
export function resolveAgentBackendForEdition(backend: AgentBackend, managedPiAgent: boolean): AgentBackend {
	return managedPiAgent && backend === "dsh" ? "pi" : backend;
}

export function visibleModuleIdsForEdition<T extends string>(modules: readonly T[], managedPiAgent: boolean): T[] {
	return modules.filter((module) => !managedPiAgent || module !== "dsh");
}

export function isDshExecutionBlockedInEdition(managedPiAgent: boolean, recordBackend?: AgentBackend, runtimeBackend?: AgentBackend): boolean {
	return managedPiAgent && (recordBackend === "dsh" || runtimeBackend === "dsh");
}
