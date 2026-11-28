import { matchesExtensionPackage } from "./extensionPackageIdentity";
import type { PiExtensionSummary } from "./types/app";
import type { McpConfigSnapshot } from "./types/mcp";
import type { Project } from "./types/project";

export const APP_SNAPSHOT_PACKAGE = "piagent-app-snapshot";
export const APP_SNAPSHOT_INSTALL_SOURCE = "local:piagent-app-snapshot";
export const COMMUNITY_COMPUTER_PACKAGE = "@injaneity/pi-computer-use";

/** Built-in chat has no project resource root; only confirmed chat projects use global MCP. */
export function computerCapabilityMcpProjectId(projectId?: string, projectKind?: Project["kind"]): string | undefined {
	return projectKind === "chat" ? undefined : projectId;
}

/** A disabled override must preserve connection details and every other MCP server. */
export function computerUseMcpConfig(snapshot: McpConfigSnapshot, enabled: boolean) {
	if (snapshot.writableError) throw new Error(snapshot.writableError);
	const file = snapshot.writableFile;
	return { ...file, mcpServers: { ...file.mcpServers, "windows-computer-use": { ...file.mcpServers?.["windows-computer-use"], disabled: !enabled } } };
}

/** Configuration readiness only; never implies the native MCP has connected successfully. */
export function resolveInstalledComputerCapabilities(extensions: PiExtensionSummary[], config: Pick<McpConfigSnapshot, "servers"> | null) {
	const find = (name: string) => extensions.find((extension) => matchesExtensionPackage(extension, name));
	const adapter = find("pi-mcp-adapter");
	const consent = find("piagent-windows-computer-use-consent");
	const snapshot = find(APP_SNAPSHOT_PACKAGE);
	const community = find(COMMUNITY_COMPUTER_PACKAGE);
	const server = config?.servers.find((item) => item.name === "windows-computer-use");
	const consentEnabled = Boolean(consent && consent.enabled !== false);
	const serverEnabled = Boolean(server && server.definition.disabled !== true);
	const adapterEnabled = Boolean(adapter && adapter.enabled !== false);
	const mcpInstalled = Boolean(adapter && consent && server);
	const mcpEnabled = adapterEnabled && consentEnabled && serverEnabled;
	const communityEnabled = Boolean(community && community.enabled !== false);
	return {
		mcpKnown: config !== null,
		adapterEnabled,
		consentEnabled,
		serverEnabled,
		mcpInstalled,
		mcpEnabled,
		computerInstalled: Boolean(community),
		computerEnabled: communityEnabled && consentEnabled && !community?.loadError,
		computerBackend: community ? "community" as const : "mcp" as const,
		computerSource: consent?.source,
		snapshotInstalled: Boolean(snapshot),
		snapshotExtensionEnabled: Boolean(snapshot && snapshot.enabled !== false),
		snapshotEnabled: Boolean(snapshot && snapshot.enabled !== false && !snapshot.loadError && mcpEnabled),
		snapshotSource: snapshot?.source,
		snapshotExtension: snapshot,
		communityInstalled: Boolean(community),
		communityEnabled,
		communityExtension: community,
	};
}
