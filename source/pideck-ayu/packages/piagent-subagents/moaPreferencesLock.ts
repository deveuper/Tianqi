import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const ownerPattern = /^owner-(\d+)-([a-f0-9-]{36})\.json$/;
const errorCode = (error: unknown): string => error && typeof error === "object" && "code" in error ? String(error.code) : "";

function dead(pid: number): boolean {
	if (!Number.isSafeInteger(pid) || pid <= 0) return false;
	try { process.kill(pid, 0); return false; }
	catch (error) { return errorCode(error) === "ESRCH"; }
}

function removeDirectory(directory: string): void {
	try { rmdirSync(directory); }
	catch (error) { if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCode(error))) throw error; }
}

function removeMarker(marker: string): void {
	try { unlinkSync(marker); }
	catch (error) { if (errorCode(error) !== "ENOENT") throw error; }
}

function removeDeadOwner(lock: string): boolean {
	try {
		const info = lstatSync(lock);
		if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("MoA 配置锁无效，原文件已保留。");
		const names = readdirSync(lock);
		// New owners publish a nonempty directory atomically. A legacy writer cannot
		// enter its critical section without publishing and verifying its own marker.
		if (names.length === 0) { rmdirSync(lock); return true; }
		const match = names.length === 1 ? ownerPattern.exec(names[0]) : null;
		if (!match) throw new Error("MoA 配置锁损坏，原文件已保留。");
		const marker = join(lock, names[0]);
		const raw = readFileSync(marker, "utf8");
		if (raw.length > 2048) throw new Error("MoA 配置锁损坏，原文件已保留。");
		const owner: unknown = JSON.parse(raw);
		const pid = Number(match[1]);
		if (!Number.isSafeInteger(pid) || pid <= 0 || !owner || typeof owner !== "object" || !("pid" in owner) || owner.pid !== pid || !("token" in owner) || owner.token !== match[2]) throw new Error("MoA 配置锁损坏，原文件已保留。");
		if (!dead(pid)) return false;
		// Only delete the exact dead owner's token. Non-recursive rmdir cannot remove
		// a replacement owner's marker, even when two processes reclaim the stale lock.
		unlinkSync(marker);
		rmdirSync(lock);
		return true;
	} catch (error) {
		if (["ENOENT", "ENOTEMPTY", "EEXIST"].includes(errorCode(error))) return false;
		throw error;
	}
}

/** Serialize the shared desktop/CLI MoA read → patch → atomic replace. */
export function withMoaConfigLock<T>(configPath: string, write: () => T): T {
	const absolute = resolve(configPath);
	mkdirSync(dirname(absolute), { recursive: true, mode: 0o700 });
	const canonical = join(realpathSync(dirname(absolute)), basename(absolute));
	const lock = `${process.platform === "win32" ? canonical.toLowerCase() : canonical}.lock`;
	const token = randomUUID();
	const name = `owner-${process.pid}-${token}`;
	const claims = `${lock}.claims`;
	const claim = join(claims, name);
	const staging = join(claim, "lock");
	const marker = join(staging, `${name}.json`);
	const deadline = Date.now() + 1000;
	for (;;) {
		try {
			mkdirSync(claims, { recursive: true, mode: 0o700 });
			const directory = lstatSync(claims);
			if (!directory.isDirectory() || directory.isSymbolicLink()) throw new Error("MoA 配置锁声明目录无效。");
			mkdirSync(claim, { mode: 0o700 });
			break;
		} catch (error) {
			if (errorCode(error) !== "ENOENT" || Date.now() >= deadline) throw error;
		}
	}
	let acquired = false;
	try {
		mkdirSync(staging, { mode: 0o700 });
		writeFileSync(marker, JSON.stringify({ pid: process.pid, token }), { encoding: "utf8", mode: 0o600, flag: "wx" });
		for (const stale of readdirSync(claims, { withFileTypes: true })) {
			const owner = ownerPattern.exec(`${stale.name}.json`);
			if (!stale.isDirectory() || stale.isSymbolicLink() || !owner || !dead(Number(owner[1]))) continue;
			const directory = join(claims, stale.name);
			const stagedLock = join(directory, "lock");
			try {
				const info = lstatSync(stagedLock);
				if (!info.isDirectory() || info.isSymbolicLink()) continue;
				removeMarker(join(stagedLock, `${stale.name}.json`));
				removeDirectory(stagedLock);
			} catch (error) { if (errorCode(error) !== "ENOENT") throw error; }
			removeDirectory(directory);
		}
		for (;;) {
			try {
				renameSync(staging, lock);
				acquired = true;
				break;
			} catch (error) {
				if (!["EEXIST", "ENOTEMPTY", "EPERM", "EACCES"].includes(errorCode(error))) throw error;
				if (removeDeadOwner(lock)) continue;
				if (Date.now() >= deadline) throw new Error("另一个会话正在保存 MoA 配置，请稍后重试；原文件已保留。");
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
			}
		}
		return write();
	} finally {
		// Rename the whole owned lock out of the shared name before deleting its marker.
		if (acquired) renameSync(lock, staging);
		removeMarker(marker);
		removeDirectory(staging);
		removeDirectory(claim);
		removeDirectory(claims);
	}
}
