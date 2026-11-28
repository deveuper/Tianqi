import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { renameWithRetry } from "../utils/fsRetry";

const pendingSaves = new Map<string, Promise<void>>();
export const configFileRevision = (raw: string | null): string => raw === null ? "missing" : createHash("sha256").update(raw).digest("hex");

async function currentRaw(filePath: string): Promise<string | null> {
	try { return await readFile(filePath, "utf8"); }
	catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

/** Match MCP's optimistic save protocol: serialize local saves and preserve external edits. */
export async function saveConfigFileWithRevision(filePath: string, raw: string, expectedRevision?: string): Promise<{ valid: boolean; error?: string; revision?: string }> {
	if (typeof expectedRevision !== "string" || (expectedRevision !== "missing" && !/^[a-f0-9]{64}$/.test(expectedRevision))) {
		return { valid: false, error: "请重新加载配置后再保存；草稿仍保留。 / Reload configuration before saving; your draft is kept." };
	}
	const path = resolve(filePath);
	const key = process.platform === "win32" ? path.toLowerCase() : path;
	const save = (pendingSaves.get(key) ?? Promise.resolve()).then(async () => {
		const conflict = { valid: false, error: "配置已在其他位置修改；草稿仍保留，请重新加载后合并。 / Configuration changed elsewhere; your draft is kept. Reload and merge it." };
		if (configFileRevision(await currentRaw(path)) !== expectedRevision) return conflict;
		await mkdir(dirname(path), { recursive: true });
		const temporary = `${path}.${randomUUID()}.tmp`;
		try {
			await writeFile(temporary, raw, { encoding: "utf8", flag: "wx", mode: 0o600 });
			const changed = new Error(conflict.error);
			try {
				await renameWithRetry(temporary, path, async () => {
					if (configFileRevision(await currentRaw(path)) !== expectedRevision) throw changed;
				});
			} catch (error) { if (error === changed) return conflict; throw error; }
			return { valid: true, revision: configFileRevision(raw) };
		} finally { await rm(temporary, { force: true }); }
	});
	const tail = save.then(() => undefined, () => undefined);
	pendingSaves.set(key, tail);
	try { return await save; }
	finally { if (pendingSaves.get(key) === tail) pendingSaves.delete(key); }
}
