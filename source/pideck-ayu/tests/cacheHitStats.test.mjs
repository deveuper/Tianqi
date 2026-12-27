import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const message = (cacheRead, text = "回答") => JSON.stringify({ message: { role: "assistant", text, usage: { input: 100 - cacheRead, cacheRead } } });

// Only replace filesystem calls. Exercise the actual streaming scanner and its byte offsets.
function fixture() {
	let content = Buffer.alloc(0);
	let ino = 1;
	const reads = [];
	const fs = {
		stat: async () => ({ size: content.length, mtimeMs: content.length, ino }),
		open: async () => ({
			close: async () => {},
			read: async (target, offset, length, position) => {
				const bytesRead = content.copy(target, offset, position, position + length);
				reads.push({ position, bytesRead });
				return { bytesRead };
			},
		}),
	};
	const load = (path) => loadTsCommonJs(path, { stubs: { "node:fs/promises": fs } });
	const { createCacheHitStatsReader, computeCacheHitStats } = load("src/main/pi/cacheHitStats.ts");
	const { scanJsonlLines } = load("src/main/sessions/jsonlLineStream.ts");
	return {
		load,
		reads,
		write(text, replaced = false) {
			content = Buffer.from(text);
			if (replaced) ino++;
			reads.length = 0;
		},
		reader: (options = {}) => createCacheHitStatsReader({ scanLines: scanJsonlLines, stat: fs.stat, ...options }),
		expected: () => ({ ...computeCacheHitStats(content.toString()) }),
		scanJsonlLines,
	};
}

test("AgentManager polls reuse unchanged stats and read only the appended bytes plus one boundary check", async () => {
	const f = fixture();
	const { AgentManager } = f.load("src/main/pi/AgentManager.ts");
	const manager = new AgentManager(
		() => undefined,
		() => null,
		{ get: () => ({}) },
		{},
	);
	const read = () => manager.cacheHitStatsReader("sample");
	const initial = (message(25, "多字节") + "\r\n").repeat(2000);
	f.write(initial);
	assert.equal((await read()).sampleCount, 2000);
	f.reads.length = 0;
	await read();
	assert.equal(f.reads.length, 0);
	const delta = message(75) + "\n";
	f.write(initial + delta);
	assert.deepEqual({ ...(await read()) }, f.expected());
	assert.equal(
		f.reads.reduce((sum, r) => sum + r.bytesRead, 0),
		Buffer.byteLength(delta) + 256,
	);
});

test("a valid trailing row is visible once, even when its newline arrives later", async () => {
	const f = fixture();
	const read = f.reader();
	const initial = message(10) + "\n" + message(50);
	for (const text of [initial, initial + "\n{", initial + "\n" + message(90) + "\n"]) {
		f.write(text);
		assert.deepEqual({ ...(await read("a")) }, f.expected());
	}
});

test("overlapping polls share the first scan and then resume at its exact boundary", async () => {
	const f = fixture();
	const starts = [];
	const gate = Promise.withResolvers();
	const started = Promise.withResolvers();
	const read = f.reader({
		scanLines: async (path, visitor, options) => {
			starts.push(options.start);
			started.resolve();
			await gate.promise;
			return f.scanJsonlLines(path, visitor, options);
		},
	});
	const initial = message(40) + "\n";
	f.write(initial);
	const first = Promise.all([read("a"), read("a")]);
	await started.promise;
	f.write(initial + message(80) + "\n");
	const next = read("a");
	gate.resolve();
	assert.deepEqual(
		(await first).map((result) => result.sampleCount),
		[1, 1],
	);
	assert.deepEqual({ ...(await next) }, f.expected());
	assert.deepEqual(starts, [0, Buffer.byteLength(initial)]);
});

test("a failed append cannot mutate the cached prefix and a replacement invalidates identical metadata", async () => {
	const f = fixture();
	let fail = false;
	const read = f.reader({
		scanLines: async (...args) => {
			const summary = await f.scanJsonlLines(...args);
			if (fail) throw new Error("read failed");
			return summary;
		},
	});
	f.write(message(10) + "\n");
	await read("a");
	f.write(message(10) + "\n" + message(90) + "\n");
	fail = true;
	assert.equal((await read("a")).sampleCount, 0);
	fail = false;
	assert.deepEqual({ ...(await read("a")) }, f.expected());
	f.write(message(80) + "\n" + message(90) + "\n", true);
	assert.deepEqual({ ...(await read("a")) }, f.expected());
});

test("capacity evicts only the least recently used session", async () => {
	const f = fixture();
	f.write(message(50) + "\n");
	const read = f.reader({ maxEntries: 2 });
	for (const path of ["a", "b", "a", "c"]) await read(path);
	f.reads.length = 0;
	await read("a");
	assert.equal(f.reads.length, 0);
	await read("b");
	assert.ok(f.reads.length > 0);
});

test("a rewrite after scanning never attaches a new anchor to stale totals", async () => {
	const f = fixture();
	f.write(message(20) + "\n");
	let once = true;
	const read = f.reader({ scanLines: async (...args) => {
		const summary = await f.scanJsonlLines(...args);
		if (once) {
			once = false;
			f.write(message(80) + "\n" + message(60) + "\n");
		}
		return summary;
	} });
	await read("sample");
	assert.deepEqual({ ...(await read("sample")) }, f.expected());
});
