import { cp, mkdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { getLocalHome, getPiAgentDir } from "../localProfile";
import type { BuiltInExtensionPathRoots } from "./builtInExtensions";
import { APP_SNAPSHOT_INSTALL_SOURCE, APP_SNAPSHOT_PACKAGE } from "../../shared/computerCapabilities";

export function isAppSnapshotSource(source: string): boolean {
	return source === APP_SNAPSHOT_INSTALL_SOURCE || resolve(getPiAgentDir(), source).toLowerCase() === join(getLocalHome(), "packages", APP_SNAPSHOT_PACKAGE).toLowerCase();
}

export async function getAppSnapshotRelease(roots?: BuiltInExtensionPathRoots): Promise<{ origin: string; version: string }> {
	if (!roots) throw new Error("Optional extension resources are unavailable.");
	const resources = roots.isDev ? join(roots.appPath, "resources") : roots.resourcesPath;
	const origin = join(resources, "optional-extensions", APP_SNAPSHOT_PACKAGE);
	const metadata = JSON.parse(await readFile(join(origin, "package.json"), "utf8"));
	if (metadata.name !== APP_SNAPSHOT_PACKAGE || typeof metadata.version !== "string") throw new Error("Invalid application snapshot package.");
	return { origin, version: metadata.version };
}

/** Only the explicitly selected optional package is copied to writable Pi storage. */
export async function resolveOptionalExtensionInstallSource(source: string, roots?: BuiltInExtensionPathRoots): Promise<string> {
	if (source !== APP_SNAPSHOT_INSTALL_SOURCE) return source;
	const { origin } = await getAppSnapshotRelease(roots);
	const destination = join(getLocalHome(), "packages", APP_SNAPSHOT_PACKAGE);
	await mkdir(destination, { recursive: true });
	for (const file of ["package.json", "index.mjs", "snapshot.mjs", "README.md"]) await cp(join(origin, file), join(destination, file));
	return destination;
}
