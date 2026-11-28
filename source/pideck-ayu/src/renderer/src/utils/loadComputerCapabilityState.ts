import { resolveInstalledComputerCapabilities } from "../../../shared/computerCapabilities";
import type { PiDesktopApi } from "../../../preload";

/** A broken MCP config cannot turn a successfully scanned installed plugin into "not installed". */
export async function loadComputerCapabilityState(api: Pick<PiDesktopApi, "extensions" | "config">, projectId?: string) {
	const [inventory, mcp] = await Promise.allSettled([api.extensions.list(), api.config.getMcp(projectId)]);
	const config = mcp.status === "fulfilled" && !mcp.value.writableError ? mcp.value : null;
	return {
		state: inventory.status === "fulfilled" ? resolveInstalledComputerCapabilities(inventory.value.extensions, config) : null,
		inventoryFailed: inventory.status === "rejected",
		mcpFailed: config === null,
	};
}
