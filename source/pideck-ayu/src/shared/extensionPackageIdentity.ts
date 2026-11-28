import type { PiExtensionSummary } from "./types/app";

/** Catalog install sources are not package names (notably local: optional packages). */
export function matchesExtensionInstallSource(extension: PiExtensionSummary, installSource: string): boolean {
	const source = installSource.trim();
	if (extension.source === source) return true;
	if (/^(?:npm|local):/.test(source)) {
		const nameAndVersion = source.replace(/^(?:npm|local):/, "");
		const versionAt = nameAndVersion.indexOf("@", nameAndVersion.startsWith("@") ? 1 : 0);
		return matchesExtensionPackage(extension, versionAt < 0 ? nameAndVersion : nameAndVersion.slice(0, versionAt));
	}
	return matchesExtensionPackage(extension, source);
}

/** Match installed package identity without treating arbitrary substrings as an installation. */
export function matchesExtensionPackage(extension: PiExtensionSummary, packageName: string): boolean {
	const expected = packageName.trim();
	if (!expected) return false;
	if (extension.packageName) return extension.packageName === expected;
	if (extension.id === expected) return true;
	const source = extension.source.trim().replace(/\s+\(filtered\)$/, "");
	if (source.startsWith("npm:")) {
		const nameAndVersion = source.slice(4);
		const versionAt = nameAndVersion.indexOf("@", nameAndVersion.startsWith("@") ? 1 : 0);
		return (versionAt < 0 ? nameAndVersion : nameAndVersion.slice(0, versionAt)) === expected;
	}
	// Absolute/local package sources emitted by pi list retain their path as source.
	return [source, extension.path ?? ""].some((value) => value.replace(/\\/g, "/").replace(/\/$/, "").endsWith(`/${expected}`));
}
