import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { QuitCleanupRegistry } = loadTsCommonJs("src/main/lifecycle/QuitCleanupRegistry.ts");
const { BuiltInExtensionsUpdater } = loadTsCommonJs("src/main/extensions/builtInExtensionsUpdater.ts", { stubs: { "./builtInExtensions": {} } });
const { SkillStoreUpdater } = loadTsCommonJs("src/main/skills/skillStoreUpdater.ts");

function fixture(fetch, managed = true) {
	const cleanup = new QuitCleanupRegistry();
	const session = {
		fromPartition(name, options) {
			assert.ok(name && !name.startsWith("persist:"));
			assert.equal(options.cache, false);
			// No setProxy override. The partition retains the system proxy policy.
			return { fetch };
		},
	};
	const { createResourceComparisonFetch } = loadTsCommonJs("src/main/update/resourceComparisonFetch.ts", {
		stubs: { electron: { session }, "../localProfile": { isManagedDistribution: () => managed } },
		globals: { AbortSignal, Headers },
	});
	const fetchImpl = createResourceComparisonFetch(cleanup);
	const options = { fetchImpl, userDataDir: "missing-user", builtinExtensionsDir: "missing-extensions", builtinSkillsDir: "missing-skills" };
	return { cleanup, fetchImpl, updaters: [new BuiltInExtensionsUpdater(options), new SkillStoreUpdater(options)] };
}

test("quitting cancels both active comparisons, suppresses fallback and leaves later cleanup intact", async () => {
	const requests = [];
	const { cleanup, updaters } = fixture((url, { signal }) => {
		requests.push({ url, signal });
		return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
	});
	let saved = false;
	cleanup.register("save", async () => { saved = true; });
	const pending = updaters.map((updater) => updater.checkRemote());
	assert.equal(requests.length, 2);
	await cleanup.runAll();
	assert.ok(saved && requests.every(({ signal }) => signal.aborted));
	for (const result of await Promise.all(pending)) assert.equal(result.code, "network");
	await Promise.all(updaters.map((updater) => updater.checkRemote()));
	assert.equal(requests.length, 2);
});

test("ordinary source failure still falls back, with no credentials, persistent cache or custom handlers", async () => {
	const calls = [];
	const { updaters } = fixture(async (url, init) => {
		calls.push({ url, init });
		if (calls.length === 1) throw new Error("unavailable");
		const files = [{ name: "example.ts", bytes: 1, sha256: "a".repeat(64) }];
		return Response.json({ schemaVersion: 1, version: "1.2", files });
	});
	const result = await updaters[0].checkRemote("dev");
	assert.equal(result.remoteVersion, "1.2");
	assert.equal(calls.length, 2);
	assert.notEqual(new URL(calls[0].url).host, new URL(calls[1].url).host);
	for (const { init } of calls) {
		assert.equal(init.credentials, "omit");
		assert.equal(init.cache, "no-store");
		assert.equal(init.bypassCustomProtocolHandlers, true);
		assert.deepEqual([...new Headers(init.headers).keys()], ["user-agent"]);
	}
});

test("per-request cancellation remains independent and other editions keep their update transport", async () => {
	assert.equal(fixture(null, false).fetchImpl, undefined);
	const { fetchImpl } = fixture(async (_, init) => init.signal);
	const timeout = new AbortController();
	const url = "https://example.invalid/manifest.json";
	const first = await fetchImpl(url, { signal: timeout.signal });
	timeout.abort();
	assert.ok(first.aborted);
	assert.equal((await fetchImpl(url)).aborted, false);
});
