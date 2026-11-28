import { randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

function removeDeadOwner(lock: string): boolean {
	try {
		const info = lstatSync(lock);
		if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("MoA 配置锁无效，原文件已保留。");
		const names = readdirSync(lock);
		// An empty directory can be an owner between mkdir and publication. Never steal it.
		if (names.length === 0) return false;
		const match = names.length === 1 ? /^owner-(\d+)-([a-f0-9-]{36})\.json$/.exec(names[0]) : null;
		if (!match) throw new Error("MoA 配置锁损坏，原文件已保留。");
		const marker = join(lock, names[0]);
		const raw = readFileSync(marker, "utf8");
		if (raw.length > 2048) throw new Error("MoA 配置锁损坏，原文件已保留。");
		const owner: unknown = JSON.parse(raw);
		const pid = Number(match[1]);
		if (!Number.isSafeInteger(pid) || pid <= 0 || !owner || typeof owner !== "object" || !("pid" in owner) || owner.pid !== pid || !("token" in owner) || owner.token !== match[2]) throw new Error("MoA 配置锁损坏，原文件已保留。");
		try {
			process.kill(pid, 0);
			return false;
		} catch (error) {
			if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ESRCH") return false;
		}
		// Only delete the exact dead owner's token. Non-recursive rmdir cannot remove
		// a replacement owner's marker, even when two processes reclaim the stale lock.
		unlinkSync(marker);
		rmdirSync(lock);
		return true;
	} catch (error) {
		if (error && typeof error === "object" && "code" in error && (error.code === "ENOENT" || error.code === "ENOTEMPTY" || error.code === "EEXIST")) return false;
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
	const marker = join(lock, `owner-${process.pid}-${token}.json`);
	const deadline = Date.now() + 1000;
	for (;;) {
		try {
			mkdirSync(lock, { mode: 0o700 });
			break;
		} catch (error) {
			if (!error || typeof error !== "object" || !("code" in error) || error.code !== "EEXIST") throw error;
			if (removeDeadOwner(lock)) continue;
			if (Date.now() >= deadline) throw new Error("另一个会话正在保存 MoA 配置，请稍后重试；原文件已保留。");
			// ponytail: synchronous saves wait at most 1s; use asynchronous admission if settings contention becomes frequent.
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
		}
	}
	try {
		const claimed = statSync(lock);
		writeFileSync(marker, JSON.stringify({ pid: process.pid, token }), { encoding: "utf8", mode: 0o600, flag: "wx" });
		const published = statSync(lock);
		const names = readdirSync(lock);
		if (claimed.dev !== published.dev || claimed.ino !== published.ino || names.length !== 1 || names[0] !== basename(marker)) throw new Error("MoA 配置锁已变化，请重试；原文件已保留。");
		return write();
	} finally {
		try { unlinkSync(marker); } catch (error) { if (!error || typeof error !== "object" || !("code" in error) || error.code !== "ENOENT") throw error; }
		try { rmdirSync(lock); } catch (error) { if (!error || typeof error !== "object" || !("code" in error) || !["ENOENT", "ENOTEMPTY", "EEXIST"].includes(String(error.code))) throw error; }
	}
}
