import { lstat, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";

const FORMAT = "piagent-memory-bundle";
const VERSION = 1;
const MAX_FILES = 10_000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_BUNDLE_BYTES = 50 * 1024 * 1024;

type MemoryFiles = Record<string, string>;

function validRelativePath(value: string): boolean {
	return (
		value.length > 0 &&
		!value.includes("\\") &&
		!value.startsWith("/") &&
		value.split("/").every((part) => part.length > 0 && part !== "." && part !== ".." && !/[<>:\"|?*\x00-\x1f]/.test(part) && !/[ .]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part)) &&
		(value.endsWith(".md") || value.endsWith(".json"))
	);
}

function checkSize(files: MemoryFiles): number {
	const entries = Object.entries(files);
	if (entries.length > MAX_FILES) throw new Error(`Memory bundle cannot contain more than ${MAX_FILES} files.`);
	let total = 0;
	const names = new Set(entries.map(([path]) => path.toLowerCase()));
	const seen = new Set<string>();
	for (const [path, content] of entries) {
		if (!validRelativePath(path) || typeof content !== "string") throw new Error("Memory bundle contains an invalid file entry.");
		const canonical = path.toLowerCase();
		if (seen.has(canonical)) throw new Error("Memory bundle contains duplicate paths.");
		seen.add(canonical);
		const parts = path.split("/");
		for (let index = 1; index < parts.length; index += 1) {
			if (names.has(parts.slice(0, index).join("/").toLowerCase())) throw new Error("Memory bundle has a file/directory path conflict.");
		}
		const bytes = Buffer.byteLength(content, "utf8");
		if (bytes > MAX_FILE_BYTES) throw new Error(`Memory file exceeds ${MAX_FILE_BYTES} bytes: ${path}`);
		total += bytes;
		if (total > MAX_BUNDLE_BYTES) throw new Error(`Memory bundle exceeds ${MAX_BUNDLE_BYTES} bytes.`);
	}
	return total;
}

async function collectFiles(root: string): Promise<MemoryFiles> {
	const result: MemoryFiles = {};
	let totalBytes = 0;
	let rootInfo;
	try {
		rootInfo = await lstat(root);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return result;
		throw error;
	}
	if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error("Pi memory directory must be a real directory.");

	const visit = async (directory: string): Promise<void> => {
		const entries = await readdir(directory, { withFileTypes: true });
		for (const entry of entries) {
			if (entry.isSymbolicLink()) continue;
			const fullPath = join(directory, entry.name);
			if (entry.isDirectory()) {
				await visit(fullPath);
				continue;
			}
			if (!entry.isFile() || !/\.(?:md|json)$/i.test(entry.name)) continue;
			const info = await lstat(fullPath);
			if (info.isSymbolicLink() || !info.isFile()) continue;
			const path = relative(root, fullPath).split(sep).join("/");
			const content = await readFile(fullPath, "utf8");
			if (!validRelativePath(path)) continue;
			if (Object.keys(result).length >= MAX_FILES) throw new Error(`Pi memory directory contains more than ${MAX_FILES} files.`);
			const bytes = Buffer.byteLength(content, "utf8");
			if (bytes > MAX_FILE_BYTES) throw new Error(`Memory file exceeds ${MAX_FILE_BYTES} bytes: ${path}`);
			totalBytes += bytes;
			if (totalBytes > MAX_BUNDLE_BYTES) throw new Error(`Pi memory directory exceeds ${MAX_BUNDLE_BYTES} bytes.`);
			result[path] = content;
		}
	};

	await visit(root);
	return result;
}

function encodeBundle(files: MemoryFiles): string {
	checkSize(files);
	const encoded = JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(), files }, null, 2);
	if (Buffer.byteLength(encoded, "utf8") > MAX_BUNDLE_BYTES) throw new Error(`Memory bundle exceeds ${MAX_BUNDLE_BYTES} bytes.`);
	return encoded;
}

function parseBundle(contents: string): MemoryFiles {
	if (Buffer.byteLength(contents, "utf8") > MAX_BUNDLE_BYTES) throw new Error(`Memory bundle exceeds ${MAX_BUNDLE_BYTES} bytes.`);
	let parsed: unknown;
	try {
		parsed = JSON.parse(contents);
	} catch {
		throw new Error("Memory bundle is not valid JSON.");
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Memory bundle format is invalid.");
	const bundle = parsed as Record<string, unknown>;
	if (bundle.format !== FORMAT || bundle.version !== VERSION || bundle.files === null || typeof bundle.files !== "object" || Array.isArray(bundle.files)) {
		throw new Error("Memory bundle format or version is not supported.");
	}
	const files = bundle.files as MemoryFiles;
	checkSize(files);
	return files;
}

export async function exportPiMemoryBundle(configDir: string): Promise<{ contents: string; files: number }> {
	const files = await collectFiles(join(configDir, "memory"));
	return { contents: encodeBundle(files), files: Object.keys(files).length };
}

/** Imports matching paths, preserving the complete pre-import directory as a local recovery bundle. */
export async function importPiMemoryBundle(configDir: string, contents: string): Promise<{ imported: number; overwritten: number; backupPath?: string }> {
	const files = parseBundle(contents);
	const memoryDir = join(configDir, "memory");
	const existing = await collectFiles(memoryDir);
	const overwritten = Object.keys(files).filter((path) => existing[path] !== undefined && existing[path] !== files[path]).length;
	let backupPath: string | undefined;
	if (Object.keys(existing).length > 0) {
		const backupDir = join(configDir, "memory-backups");
		await mkdir(backupDir, { recursive: true });
		backupPath = join(backupDir, `memory-before-import-${Date.now()}-${randomUUID()}.json`);
		await writeFile(backupPath, encodeBundle(existing), { encoding: "utf8", flag: "wx" });
	}

	for (const path of Object.keys(files)) {
		const target = resolve(memoryDir, ...path.split("/"));
		const rel = relative(resolve(memoryDir), target);
		if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || resolve(target) === resolve(memoryDir)) throw new Error("Memory bundle path escapes its data directory.");
		let parent = resolve(memoryDir);
		for (const part of path.split("/").slice(0, -1)) {
			parent = join(parent, part);
			try {
				const info = await lstat(parent);
				if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Memory bundle target contains a non-directory path.");
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
			}
		}
		try {
			const info = await lstat(target);
			if (info.isSymbolicLink() || !info.isFile()) throw new Error("Memory bundle cannot overwrite a non-file target.");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
	}

	for (const [path, content] of Object.entries(files)) {
		if (existing[path] === content) continue;
		let parent = resolve(memoryDir);
		for (const part of path.split("/").slice(0, -1)) {
			parent = join(parent, part);
			await mkdir(parent, { recursive: true });
		}
		const target = join(memoryDir, ...path.split("/"));
		await writeFile(target, content, "utf8");
	}
	return { imported: Object.keys(files).length - Object.keys(files).filter((path) => existing[path] === files[path]).length, overwritten, backupPath };
}
