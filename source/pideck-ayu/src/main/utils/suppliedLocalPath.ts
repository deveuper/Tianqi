import { isAbsolute } from "node:path";

/** Explicit paths let automation reuse the normal import/export handlers without a dialog. */
export function suppliedLocalPath(value: unknown): string | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "string" || !value.trim() || value.length > 4096 || value.includes("\0") || !isAbsolute(value)) throw new Error("Invalid absolute file path.");
	return value;
}
