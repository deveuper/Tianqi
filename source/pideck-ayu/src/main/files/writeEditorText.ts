import { open } from "node:fs/promises";
import { resolve } from "node:path";

const pending = new Map<string, Promise<void>>();
const conflict = () => new Error("EDITOR_DISK_CONFLICT");

// The path has already passed project access checks. Never open with "w" here:
// it would truncate the file before we could check the editor's baseline.
async function writeMatchingFile(path: string, content: string, saved: string): Promise<void> {
	const file = await open(path, "r+").catch((error: NodeJS.ErrnoException) => {
		if (error.code === "ENOENT") throw conflict();
		throw error;
	});
	try {
		const before = await file.stat();
		const expected = Buffer.from(saved);
		if (!before.isFile() || before.size !== expected.length) throw conflict();
		const chunk = Buffer.allocUnsafe(Math.min(expected.length, 64 * 1024));
		for (let offset = 0; offset < expected.length;) {
			const { bytesRead } = await file.read(chunk, 0, Math.min(chunk.length, expected.length - offset), offset);
			if (!bytesRead || !chunk.subarray(0, bytesRead).equals(expected.subarray(offset, offset + bytesRead))) throw conflict();
			offset += bytesRead;
		}
		const data = Buffer.from(content);
		const latest = await file.stat();
		if (latest.size !== before.size || latest.mtimeMs !== before.mtimeMs) throw conflict();
		for (let offset = 0; offset < data.length;) {
			const { bytesWritten } = await file.write(data, offset, data.length - offset, offset);
			if (!bytesWritten) throw new Error("Incomplete file write");
			offset += bytesWritten;
		}
		if (data.length < before.size) await file.truncate(data.length);
	} finally {
		await file.close();
	}
}

/** Serialize competing editor saves in this process, even from separate windows. */
export async function writeEditorText(path: string, content: string, saved: string): Promise<void> {
	const absolute = resolve(path);
	const key = process.platform === "win32" ? absolute.toLowerCase() : absolute;
	const write = () => writeMatchingFile(path, content, saved);
	const task = (pending.get(key) ?? Promise.resolve()).then(write, write);
	pending.set(key, task);
	try {
		await task;
	} finally {
		if (pending.get(key) === task) pending.delete(key);
	}
}
