import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { BOSS_STATE_WIDGET, parseBossWidgetState, resolveSessionBossState, bossCancellationCommand } = loadTsCommonJs("src/shared/bossWidgetState.ts");
const runId = "9f87ac87-b9ed-468b-a412-671a601f4785";
const snapshot = {
	v: 1,
	enabled: true,
	bytes: 12,
	groups: [{ name: "codex/design", at: 123, resumable: true, excerpt: false }],
	nativeProfiles: ["codex"],
	activity: { id: runId, participant: "claude/review", from: "codex/design", startedAt: 456, phase: "running", step: "tool", tool: "Read" },
};

test("decodes the first line and retains only public Boss metadata", () => {
	const decorated = { ...snapshot, file: "private.jsonl", groups: [{ ...snapshot.groups[0], text: "private result" }], activity: { ...snapshot.activity, token: "private" } };
	const result = parseBossWidgetState([JSON.stringify(decorated), "ignored"]);
	assert.deepEqual(JSON.parse(JSON.stringify(result)), snapshot);
	assert.equal(parseBossWidgetState([JSON.stringify({ ...snapshot, activity: undefined })]).activity, undefined);
});

test("group usage exposes only valid counters, preserving zero and scope without fabricating missing fields", () => {
	const group = { ...snapshot.groups[0], usageScope: "native-session", usage: { input: 4000, cacheRead: 0, output: -1, cacheWrite: "123", secret: "private" } };
	const parse = (entry) => JSON.parse(JSON.stringify(parseBossWidgetState([JSON.stringify({ ...snapshot, groups: [entry] })]).groups[0]));
	assert.deepEqual(parse(group), { ...snapshot.groups[0], usageScope: "native-session", usage: { input: 4000, cacheRead: 0 } });
	assert.deepEqual(parse({ ...group, usage: { input: Number.MAX_SAFE_INTEGER + 1 } }), snapshot.groups[0]);
	assert.deepEqual(parse({ ...group, usageScope: "private" }), snapshot.groups[0]);
});

test("rejects malformed, unbounded and command-shaped widget metadata", () => {
	for (const invalid of [
		null,
		{ ...snapshot, v: 2 },
		{ ...snapshot, bytes: -1 },
		{ ...snapshot, nativeProfiles: ["unknown"] },
		{ ...snapshot, groups: [null] },
		{ ...snapshot, groups: [{ ...snapshot.groups[0], at: -1 }] },
		{ ...snapshot, groups: [{ ...snapshot.groups[0], name: "codex/design --from moa" }] },
		{ ...snapshot, groups: Array(4000).fill(snapshot.groups[0]) },
		{ ...snapshot, activity: { ...snapshot.activity, id: "other argument" } },
		{ ...snapshot, activity: { ...snapshot.activity, phase: "fabricated" } },
		{ ...snapshot, activity: { ...snapshot.activity, tool: "C:\\secret\\file.txt" } },
	])
		assert.equal(parseBossWidgetState([JSON.stringify(invalid)]), undefined);
	assert.equal(parseBossWidgetState(["Boss started"]), undefined);
	assert.equal(parseBossWidgetState(new Array(1)), undefined);
});

test("a widget is unavailable after rebinding, runtime termination, or leaving Pi", () => {
	const runtime = { agentId: "live", runtimeGeneration: 2, status: "idle", backend: "pi" };
	const ui = { agentId: "live", runtimeGeneration: 2, widgets: { [BOSS_STATE_WIDGET]: [JSON.stringify(snapshot)] } };
	assert.equal(resolveSessionBossState(runtime, ui)?.activity?.participant, "claude/review");
	for (const next of [undefined, { ...runtime, agentId: "new" }, { ...runtime, runtimeGeneration: 3 }, { ...runtime, status: "closed" }, { ...runtime, status: "starting" }, { ...runtime, backend: "dsh" }, { ...runtime, backend: "imagegen" }]) {
		assert.equal(resolveSessionBossState(next, ui), undefined);
	}
	assert.equal(resolveSessionBossState(runtime, undefined), undefined);
});

test("only a cancellable handoff with a runtime-issued ID exposes targeted cancel", () => {
	assert.equal(bossCancellationCommand(snapshot.activity), `/boss cancel ${runId}`);
	assert.equal(bossCancellationCommand({ ...snapshot.activity, phase: "starting" }), `/boss cancel ${runId}`);
	for (const phase of ["cancelling", "completed", "failed", "cancelled"]) assert.equal(bossCancellationCommand({ ...snapshot.activity, phase }), undefined);
	assert.equal(bossCancellationCommand({ ...snapshot.activity, id: undefined }), undefined);
});
