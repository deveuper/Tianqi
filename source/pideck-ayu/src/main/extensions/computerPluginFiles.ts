import { existsSync } from "node:fs";
import { join } from "node:path";
import { APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE } from "../../shared/computerCapabilities";

/** Registered packages and runnable packages are distinct; this check never loads plugin code. */
export function computerPluginFileError(packageName: string, directory: string, metadata: unknown, agentDirectory: string, windows: boolean): string | undefined {
	if (![APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE].includes(packageName)) return undefined;
	const entries = (metadata as { pi?: { extensions?: unknown } })?.pi?.extensions;
	if (!Array.isArray(entries) || !entries.length || entries.some((entry) => typeof entry !== "string" || !existsSync(join(directory, entry)))) return "entry-missing";
	if (packageName === COMMUNITY_COMPUTER_PACKAGE && windows && !existsSync(join(agentDirectory, "helpers", "pi-computer-use", "windows-bridge.exe"))) return "helper-missing";
	return undefined;
}
