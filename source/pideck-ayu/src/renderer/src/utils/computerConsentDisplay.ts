import type { AgentUiRequest } from "../../../shared/types";

export function isComputerObservationConsent(request: AgentUiRequest): boolean {
	return request.method === "select" && request.title.startsWith("允许电脑只读观察？");
}

/** Only the gate's current dialog can turn an executing tool into waiting. */
export function isComputerConsentWaiting(toolName: string, request: AgentUiRequest | undefined): boolean {
	if (!request || (request.method !== "confirm" && request.method !== "select")) return false;
	if (!request.title.startsWith("允许本次电脑操作？") && !request.title.startsWith("允许电脑只读观察？")) return false;
	const details = `${request.title}\n${request.message ?? ""}`;
	return details.split(/\r?\n/).some((line) => line === `操作：${toolName}`);
}
