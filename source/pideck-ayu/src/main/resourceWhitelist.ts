import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve } from "node:path";
import { minimatch } from "minimatch";
import ignore from "ignore";
import { lstat, mkdir, readFile, rmdir, unlink, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { renameWithRetry } from "./utils/fsRetry";

/**
 * 资源白名单解析器的公共件：skills 与 prompts 白名单模式（--no-X + 逐条 --X 注入）
 * 共享的过滤规则，逐条对齐 pi 0.85 的 package-manager.js：
 *   - ignore 规则（.gitignore/.ignore/.fdignore，逐目录前缀化）
 *   - settings 数组的 override patterns（! 排除 / + 强制包含 / - 强制排除）
 *   - applyPatterns（include → exclude → force-include → force-exclude）
 *   - matchesAnyPattern（minimatch：相对路径/文件名/绝对路径；SKILL.md 额外匹配父目录）
 *   - settings.json 读取与本地路径解析
 */
export const SKILL_FILE = "SKILL.md";
const IGNORE_FILE_NAMES = [".gitignore", ".ignore", ".fdignore"];

export function toPosixPath(p: string): string {
	return p.split("\\").join("/");
}

export function isFileEntry(entry: import("node:fs").Dirent, fullPath: string): boolean {
	if (entry.isFile()) return true;
	if (!entry.isSymbolicLink()) return false;
	try {
		return statSync(fullPath).isFile();
	} catch {
		return false;
	}
}

export function isDirEntry(entry: import("node:fs").Dirent, fullPath: string): boolean {
	if (entry.isDirectory()) return true;
	if (!entry.isSymbolicLink()) return false;
	try {
		return statSync(fullPath).isDirectory();
	} catch {
		return false;
	}
}

/** settings 数组的 override pattern 前缀（与 pi 的 isPattern/isOverridePattern 一致）。 */
export function isOverridePattern(entry: string): boolean {
	return entry.startsWith("!") || entry.startsWith("+") || entry.startsWith("-");
}

function isPattern(entry: string): boolean {
	return isOverridePattern(entry) || entry.includes("*") || entry.includes("?");
}

/** 拆分 settings 数组条目：plain（显式路径）与 patterns（过滤规则）。 */
export function splitResourceEntries(entries: unknown[]): { plain: string[]; patterns: string[] } {
	const plain: string[] = [];
	const patterns: string[] = [];
	for (const entry of entries) {
		if (typeof entry !== "string") continue;
		if (isPattern(entry)) patterns.push(entry);
		else plain.push(entry);
	}
	return { plain, patterns };
}

/** 读取 settings.json 并返回对象；文件缺失/损坏返回空对象。 */
export function readSettingsObject(settingsFile: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(readFileSync(settingsFile, "utf8").replace(/^\uFEFF/, ""));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		return parsed as Record<string, unknown>;
	} catch {
		return {};
	}
}

/** Reuse Pi's configured executable and argument prefix for package discovery/version checks. */
export function readConfiguredNpmCommand(settingsFile: string): string[] {
	const configured = readSettingsObject(settingsFile).npmCommand;
	if (Array.isArray(configured) && configured.length > 0 && configured.every((entry) => typeof entry === "string" && entry.trim().length > 0 && !/[\r\n\0]/.test(entry))) {
		return configured;
	}
	return ["npm"];
}

export function readStringArray(settings: Record<string, unknown>, key: string): string[] {
	const value = settings[key];
	return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export type NativeResourceKind = "skills" | "prompts" | "extensions";

/** Same scope/base semantics as Pi's auto-discovered resources; packages keep their own filters. */
export function nativeResourceEnabled(filePath: string, baseDir: string, entries: unknown): boolean {
	return passesOverrides(filePath, baseDir, Array.isArray(entries) ? entries.filter((entry): entry is string => typeof entry === "string") : []);
}

export function nativeAgentSkillBase(filePath: string, fallback: string): string {
	const normalized = toPosixPath(filePath);
	const index = normalized.toLowerCase().lastIndexOf("/.agents/skills/");
	return index < 0 ? fallback : resolve(normalized.slice(0, index), ".agents");
}

/** Exact absolute overrides remain unambiguous for .pi and .agents resources in the same layer. */
export function nativeResourceToggleEntries(entries: unknown, paths: string[], baseDir: string, enabled: boolean): unknown[] {
	if (entries !== undefined && !Array.isArray(entries)) throw new Error("Invalid native resource settings array.");
	const existing = Array.isArray(entries) ? entries : [];
	const unique = [...new Set(paths.map((path) => toPosixPath(resolve(path))))];
	if (unique.length === 0 || unique.some((path) => !path || /[\r\n\0]/.test(path))) throw new Error("Invalid resource path.");
	const kept = existing.filter((entry) => typeof entry !== "string" || !(entry.startsWith("+") || entry.startsWith("-")) || !unique.some((path) => matchesAnyExactPattern(path, [entry.slice(1)], baseDir)));
	return [...kept, ...unique.map((path) => `${enabled ? "+" : "-"}${path}`)];
}

/**
 * Change only requested fields under Pi's settings.json.lock directory protocol. Existing
 * locks are waited on briefly, never removed or reclaimed. Pi 1.0.3 FileSettingsStorage writes
 * directly and reads a missing file before locking, so it cannot provide this atomic mutation.
 */
export async function updateNativeResourceSettings(settingsFile: string, kind: NativeResourceKind, paths: string[], enabled: boolean, mutate?: (settings: Record<string, unknown>) => void, invalidJsonMessage = "Settings JSON is invalid; reload or repair it before changing a resource."): Promise<void> {
	const directory = dirname(settingsFile);
	await mkdir(directory, { recursive: true });
	const lockPath = `${settingsFile}.lock`;
	let ownedLock: import("node:fs").Stats | undefined;
	let temporary: string | undefined;
	const ownsLock = async (): Promise<boolean> => {
		if (!ownedLock) return false;
		const current = await lstat(lockPath).catch(() => undefined);
		return Boolean(current?.isDirectory() && current.dev === ownedLock.dev && current.ino === ownedLock.ino && current.birthtimeMs === ownedLock.birthtimeMs);
	};
	try {
		for (let attempt = 0; attempt < 20; attempt += 1) {
			try { await mkdir(lockPath); ownedLock = await lstat(lockPath); break; }
			catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
				if (attempt === 19) throw new Error("Settings are busy; retry after the other update finishes.");
				await new Promise((done) => setTimeout(done, 20));
			}
		}
		const readCurrent = async (): Promise<string | undefined> => {
			try { return await readFile(settingsFile, "utf8"); }
			catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
		};
		const original = await readCurrent();
		const originalStat = await lstat(settingsFile).catch((error: NodeJS.ErrnoException) => { if (error.code === "ENOENT") return undefined; throw error; });
		if (originalStat?.isSymbolicLink()) throw new Error("Settings must be a regular file before changing a resource.");
		let parsed: unknown;
		try { parsed = original === undefined ? {} : JSON.parse(original.replace(/^\uFEFF/, "")); }
		catch { throw new Error(invalidJsonMessage); }
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(invalidJsonMessage);
		const settings = parsed as Record<string, unknown>;
		settings[kind] = nativeResourceToggleEntries(settings[kind], paths, directory, enabled);
		mutate?.(settings);
		const next = `${original?.startsWith("\uFEFF") ? "\uFEFF" : ""}${JSON.stringify(settings, null, 2)}\n`;
		if (next === original) return;
		temporary = join(directory, `.${basename(settingsFile)}.${randomUUID()}.tmp`);
		await writeFile(temporary, next, { encoding: "utf8", flag: "wx" });
		await renameWithRetry(temporary, settingsFile, async () => {
			if (!(await ownsLock())) throw new Error("Settings lock changed; reload before changing a resource.");
			if ((await readCurrent()) !== original) throw new Error("Settings changed on disk; reload before changing a resource.");
		});
	} finally {
		if (temporary) await unlink(temporary).catch(() => undefined);
		if (await ownsLock()) await rmdir(lockPath).catch(() => undefined);
	}
}

// ── ignore 规则（对齐 pi 的 addIgnoreRules / prefixIgnorePattern） ──

function prefixIgnorePattern(line: string, prefix: string): string | null {
	const trimmed = line.trim();
	if (!trimmed) return null;
	if (trimmed.startsWith("#") && !trimmed.startsWith("\\#")) return null;
	let pattern = line;
	let negated = false;
	if (pattern.startsWith("!")) {
		negated = true;
		pattern = pattern.slice(1);
	} else if (pattern.startsWith("\\!")) {
		pattern = pattern.slice(1);
	}
	if (pattern.startsWith("/")) pattern = pattern.slice(1);
	const prefixed = prefix ? `${prefix}${pattern}` : pattern;
	return negated ? `!${prefixed}` : prefixed;
}

/** 逐目录加载 .gitignore/.ignore/.fdignore，规则按相对 root 的目录前缀化（与 pi 相同）。 */
export function addIgnoreRules(ig: ReturnType<typeof ignore>, dir: string, rootDir: string): void {
	const relativeDir = relative(rootDir, dir);
	const prefix = relativeDir ? `${toPosixPath(relativeDir)}/` : "";
	for (const filename of IGNORE_FILE_NAMES) {
		const ignorePath = join(dir, filename);
		if (!existsSync(ignorePath)) continue;
		try {
			const patterns = readFileSync(ignorePath, "utf8")
				.split(/\r?\n/)
				.map((line) => prefixIgnorePattern(line, prefix))
				.filter((line): line is string => Boolean(line));
			if (patterns.length > 0) ig.add(patterns);
		} catch {
			// 规则文件不可读：忽略，与 pi 行为一致
		}
	}
}

// ── override patterns（对齐 pi 的 matchesAnyPattern / isEnabledByOverrides） ──

/**
 * 与 pi 的 matchesAnyPattern 对齐：pattern 依次匹配相对 baseDir 路径、文件名、
 * 绝对路径；SKILL.md 额外匹配父目录的相对路径/父目录名/父目录绝对路径。
 * prompts 文件名不是 SKILL.md，自然退化为前三种匹配（与 pi 一致）。
 */
export function matchesAnyPattern(filePath: string, patterns: string[], baseDir: string): boolean {
	const rel = toPosixPath(relative(baseDir, filePath));
	const name = basename(filePath);
	const filePathPosix = toPosixPath(filePath);
	const isSkillFile = name === SKILL_FILE;
	const parentDir = isSkillFile ? dirname(filePath) : undefined;
	const parentRel = parentDir ? toPosixPath(relative(baseDir, parentDir)) : undefined;
	const parentName = parentDir ? basename(parentDir) : undefined;
	const parentDirPosix = parentDir ? toPosixPath(parentDir) : undefined;
	return patterns.some((pattern) => {
		const normalized = toPosixPath(pattern);
		if (minimatch(rel, normalized) || minimatch(name, normalized) || minimatch(filePathPosix, normalized)) {
			return true;
		}
		if (!isSkillFile) return false;
		return Boolean(parentRel && parentName && parentDirPosix && (minimatch(parentRel, normalized) || minimatch(parentName, normalized) || minimatch(parentDirPosix, normalized)));
	});
}

function normalizeExactPattern(pattern: string): string {
	const normalized = pattern.startsWith("./") || pattern.startsWith(".\\") ? pattern.slice(2) : pattern;
	return toPosixPath(normalized);
}

/** `+`/`-` overrides in pi 0.85 match exact paths, never glob expressions or bare filenames. */
export function matchesAnyExactPattern(filePath: string, patterns: string[], baseDir: string): boolean {
	if (patterns.length === 0) return false;
	const rel = toPosixPath(relative(baseDir, filePath));
	const filePathPosix = toPosixPath(filePath);
	const isSkillFile = basename(filePath) === SKILL_FILE;
	const parentDir = isSkillFile ? dirname(filePath) : undefined;
	const parentRel = parentDir ? toPosixPath(relative(baseDir, parentDir)) : undefined;
	const parentDirPosix = parentDir ? toPosixPath(parentDir) : undefined;
	return patterns.some((pattern) => {
		const normalized = normalizeExactPattern(pattern);
		if (normalized === rel || normalized === filePathPosix) return true;
		return Boolean(isSkillFile && parentRel !== undefined && parentDirPosix !== undefined && (normalized === parentRel || normalized === parentDirPosix));
	});
}

/**
 * settings 数组的 override 过滤（对齐 pi 的 isEnabledByOverrides）：
 * `!` 使用 glob 排除；`+`/`-` 只按精确路径判定，且 `-` 最后生效。
 */
export function passesOverrides(filePath: string, baseDir: string, patterns: string[]): boolean {
	const excludes = patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1));
	const forceIncludes = patterns.filter((p) => p.startsWith("+")).map((p) => p.slice(1));
	const forceExcludes = patterns.filter((p) => p.startsWith("-")).map((p) => p.slice(1));
	let enabled = true;
	if (excludes.length > 0 && matchesAnyPattern(filePath, excludes, baseDir)) enabled = false;
	if (forceIncludes.length > 0 && matchesAnyExactPattern(filePath, forceIncludes, baseDir)) enabled = true;
	if (forceExcludes.length > 0 && matchesAnyExactPattern(filePath, forceExcludes, baseDir)) enabled = false;
	return enabled;
}

/** 对齐 pi 的 applyPatterns：include（普通条目，无则全量）→ exclude(!) → force-include(+) → force-exclude(-)。 */
export function applyPatterns(allPaths: string[], patterns: string[], baseDir: string): Set<string> {
	const includes = patterns.filter((p) => !isOverridePattern(p));
	const excludes = patterns.filter((p) => p.startsWith("!")).map((p) => p.slice(1));
	const forceIncludes = patterns.filter((p) => p.startsWith("+")).map((p) => p.slice(1));
	const forceExcludes = patterns.filter((p) => p.startsWith("-")).map((p) => p.slice(1));

	let result: string[];
	if (includes.length === 0) {
		result = [...allPaths];
	} else {
		result = allPaths.filter((filePath) => matchesAnyPattern(filePath, includes, baseDir));
	}
	if (excludes.length > 0) {
		result = result.filter((filePath) => !matchesAnyPattern(filePath, excludes, baseDir));
	}
	if (forceIncludes.length > 0) {
		for (const filePath of allPaths) {
			if (!result.includes(filePath) && matchesAnyExactPattern(filePath, forceIncludes, baseDir)) {
				result.push(filePath);
			}
		}
	}
	if (forceExcludes.length > 0) {
		result = result.filter((filePath) => !matchesAnyExactPattern(filePath, forceExcludes, baseDir));
	}
	return new Set(result);
}

/** autoload:false 的 delta 开关语义；只返回 pattern 明确命中的资源。 */
export function applyAutoloadDisabledPatterns(allPaths: string[], patterns: string[], baseDir: string): Map<string, boolean> {
	const result = new Map<string, boolean>();
	for (const pattern of patterns) {
		const prefix = pattern[0];
		const target = prefix === "+" || prefix === "-" || prefix === "!" ? pattern.slice(1) : pattern;
		const exact = prefix === "+" || prefix === "-";
		const enabled = prefix !== "-" && prefix !== "!";
		for (const filePath of allPaths) {
			const matches = exact ? matchesAnyExactPattern(filePath, [target], baseDir) : matchesAnyPattern(filePath, [target], baseDir);
			if (matches) result.set(filePath, enabled);
		}
	}
	return result;
}

/**
 * 按 pi 的 resolvePath 语义解析本地路径：支持绝对路径、~（家目录）与相对 base。
 * 解析失败返回 null（调用方跳过该源）。
 */
export function resolveFromBase(input: string, base: string): string | null {
	const trimmed = input.replace(/^["']|["']$/g, "").trim();
	if (!trimmed) return null;
	if (trimmed === "~") return homedir();
	if (trimmed.startsWith("~/") || trimmed.startsWith("~\\")) {
		return join(homedir(), trimmed.slice(2));
	}
	if (isAbsolute(trimmed)) return normalize(trimmed);
	return resolve(base, trimmed);
}
