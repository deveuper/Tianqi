import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const tick = () => new Promise(resolve => setImmediate(resolve));
const version = { mtimeMs: 1, size: 2 };

function delayedCache() {
	const writes = [];
	const releases = [];
	const { SessionSummaryCache } = loadTsCommonJs("src/main/sessions/sessionSummaryCache.ts", { stubs: {
		electron: {},
		"node:fs/promises": {
			mkdir: async () => {},
			writeFile: async (_, body) => {
				writes.push(JSON.parse(body).entries);
				await new Promise((resolve, reject) => releases.push({resolve, reject}));
			},
		},
		"../utils/fsRetry": { renameWithRetry: async () => {} },
	} });
	return { cache: new SessionSummaryCache("demo.json", "fixture"), releases, writes };
}

test("an update during a summary write survives concurrent exit flushes", async () => {
	const { cache, writes, releases } = delayedCache();
	cache.set("a", version, "first");
	const first = cache.flush();
	await tick();
	cache.set("a", version, "second");
	const pending = Promise.all([cache.flush(), cache.flush()]);
	releases[0].resolve();
	await tick();
	assert.equal(writes.length, 2);
	assert.equal(writes[1].a.value, "second");
	releases[1].resolve();
	await Promise.all([pending, first]);
});

test("exit waits on a pending save and a failed save can be retried", async () => {
	const { cache, writes, releases } = delayedCache();
	cache.set("b", version, "retry");
	const first = cache.flush();
	await tick();
	releases[0].reject(new Error("locked"));
	await first;
	const retry = cache.flush();
	await tick();
	assert.equal(writes.length, 2);
	let finished = false;
	const last = cache.flush().then(() => { finished = true; });
	await tick();
	assert.equal(finished, false);
	releases[1].resolve();
	await Promise.all([last, retry]);
	assert.equal(writes.length, 2);
});
