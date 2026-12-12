import type { AppSettings } from "./types";

/** Version and CLI probe results belong to the saved executable and its execution environment. */
export function piVersionSource(settings: Pick<AppSettings, "customPiPath" | "wslEnabled" | "wslDistro" | "wslUser">): string {
	const path = typeof settings.customPiPath === "string" ? settings.customPiPath.trim() : "";
	return JSON.stringify(settings.wslEnabled ? [path, settings.wslDistro, settings.wslUser] : [path]);
}
