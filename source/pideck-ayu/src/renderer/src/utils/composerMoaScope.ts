import type { MoaScope } from "../../../shared/types/moa";
import { GUIDE_BOOTSTRAP_SESSION_ID } from "./chatSessionBootstrap";

/** Only the known renderer-only welcome draft omits a persistent session identity. */
export function composerMoaScope(sessionId: string, projectPath?: string): MoaScope | undefined {
	if (sessionId === GUIDE_BOOTSTRAP_SESSION_ID) return projectPath ? { projectPath } : undefined;
	return { sessionId, ...(projectPath ? { projectPath } : {}) };
}
