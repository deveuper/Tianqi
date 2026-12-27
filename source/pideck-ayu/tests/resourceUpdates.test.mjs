import assert from "node:assert/strict";
import test from "node:test";
import { atom, createStore } from "jotai";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { githubPackageSource, gitPackageTrackingRef, npmTrackingSpec } = loadTsCommonJs("src/main/extensions/packageUpdateSource.ts");
const { packageUpdateRows, readResourceUpdateRows, processResourceUpdateQueue } = loadTsCommonJs("src/renderer/src/components/app/settings/resourceUpdateQueue.ts");

test("resource updates distinguish fixed npm specs and inspect only bounded GitHub references", () => {
	assert.equal(npmTrackingSpec("npm:@example/fixture"), "@example/fixture");
	assert.equal(npmTrackingSpec("npm:fixture@latest"), "fixture");
	assert.equal(npmTrackingSpec("npm:fixture@1.2.3"), undefined);
	assert.equal(npmTrackingSpec("npm:fixture@^1"), undefined);
	assert.equal(npmTrackingSpec("npm:--registry"), undefined);
	const source = githubPackageSource("git:github.com/example/fixture.git@releases/next");
	assert.equal(JSON.stringify(source), JSON.stringify({ owner: "example", repo: "fixture", ref: "releases/next" }));
	assert.equal(gitPackageTrackingRef(source.ref, "refs/remotes/origin/main"), "releases/next");
	assert.equal(gitPackageTrackingRef(undefined, "refs/remotes/origin/develop"), "develop");
	assert.equal(gitPackageTrackingRef(undefined, "refs/remotes/origin/HEAD"), undefined);
	assert.equal(githubPackageSource("git:https://somewhere.invalid/example/fixture"), undefined);
	assert.equal(githubPackageSource("git:https://github.com/example/fixture@../main"), undefined);
});

test("package rows separate ambiguous scope, current npm, and differing Git commits", () => {
	const npm = { id: "npm", source: "npm:fixture", scope: "user", currentVersion: "1.0.0", latestVersion: "2.0.0", hasUpdate: true };
	const git = { id: "git", source: "git:github.com/example/fixture@dev", scope: "user", gitUpdate: { currentCommit: "a".repeat(40), remoteCommit: "b".repeat(40), ref: "dev" } };
	const project = { ...npm, id: "project", scope: "project" };
	assert.equal(packageUpdateRows([npm])[0].status, "available");
	assert.equal(packageUpdateRows([npm, project])[0].status, "manual");
	assert.equal(packageUpdateRows([project])[0].status, "manual");
	assert.equal(packageUpdateRows([git])[0].status, "different");
	assert.equal(packageUpdateRows([git])[0].current, "a".repeat(10));
});

test("update checks list unversioned skills and MCP without making an update claim", async () => {
	const read = async (branch) => {
		assert.equal(branch, "dev");
		return { ok: true, hasUpdate: true, localVersion: "1", remoteVersion: "2", changedFiles: ["fixture/SKILL.md"] };
	};
	const api = {
		extensions: { list: async (force, refresh) => {
			assert.equal(force && refresh, true);
			return { extensions: [] };
		}, builtInCheck: read },
		contentStore: { skillsCheck: read },
		skills: { list: async () => ({ skills: [{ id: "local", name: "Local Skill" }] }) },
		config: { getMcp: async () => ({ servers: [{ name: "Local MCP", definition: { env: { EXAMPLE: "not exposed" } } }] }) },
	};
	const rows = await readResourceUpdateRows(api, "dev", true);
	assert.equal(rows.find((row) => row.kind === "builtinExtensions").status, "different");
	assert.equal(rows.find((row) => row.kind === "builtinSkills").status, "different");
	const upstream = await readResourceUpdateRows(api, "dev", false);
	assert.equal(upstream.find((row) => row.kind === "builtinExtensions").status, "available");
	assert.equal(upstream.find((row) => row.kind === "builtinSkills").status, "available");
	assert.equal(rows.find((row) => row.kind === "skill").status, "manual");
	assert.equal(rows.find((row) => row.kind === "mcp").status, "manual");
	assert.ok(!JSON.stringify(rows).includes("not exposed"));
});

test("pause finishes an in-flight install and resumes later rows in order", async () => {
	const rows = ["first", "second", "third"].map((id) => ({ id, kind: "package", name: id, status: "available" }));
	const events = [];
	let release;
	let paused = false;
	const apply = async ({ id }) => {
		if (id === "first") await new Promise((resolve) => { release = resolve; });
		if (id === "second") throw new Error("fixture failed");
		return "updated";
	};
	const status = (id, next) => events.push(`${id}:${next}`);
	const run = processResourceUpdateQueue(rows, () => paused, apply, status);
	paused = true;
	release();
	const remaining = await run;
	assert.equal(JSON.stringify(remaining), JSON.stringify(rows.slice(1)));
	assert.deepEqual(events, ["first:running", "first:updated", "second:paused", "third:paused"]);
	paused = false;
	assert.equal((await processResourceUpdateQueue(remaining, () => paused, apply, status)).length, 0);
	assert.deepEqual(events.slice(4), ["second:running", "second:error", "third:running", "third:updated"]);
});

test("changing registry waits for a successful save, bypasses remote cache and verifies the installed version", async () => {
	const store = createStore();
	const { switchResourceRegistryAtom, checkResourceUpdatesAtom, runResourceUpdateQueueAtom, resourceUpdateStateAtom } =
		loadTsCommonJs("src/renderer/src/components/app/settings/resourceUpdateState.ts", { stubs: {
			"../../../atoms/computer-plugin-atoms": { workingAgentsAtom: atom(false), computerPluginUpdateStatusAtom: atom({ phase: "idle" }) },
		} });
	const calls = [];
	const check = async () => ({ ok: true, hasUpdate: false });
	const api = {
		extensions: {
			list: async (versions, refresh) => {
				calls.push([versions, refresh]);
				return { extensions: [{ id: "x", source: "npm:fixture", scope: "user", currentVersion: "1.0.0", latestVersion: "2.0.0", hasUpdate: true }] };
			},
			builtInCheck: check,
			updateOne: async (...args) => {
				calls.push(args);
				return { updated: true, installedVersion: "2.0.0" };
			},
		},
		contentStore: { skillsCheck: check }, skills: { list: async () => ({ skills: [] }) }, config: { getMcp: async () => ({ servers: [] }) },
	};
	const state = () => store.get(resourceUpdateStateAtom);
	await store.set(checkResourceUpdatesAtom, api, "dev", true);
	await store.set(switchResourceRegistryAtom, api, true, async () => false);
	assert.equal(state().failed, true);
	assert.equal(state().rows[0].current, "1.0.0");
	assert.deepEqual(calls, [[true, false]]);
	await store.set(switchResourceRegistryAtom, api, true, async () => {
		assert.equal(state().checking, true);
		await store.set(runResourceUpdateQueueAtom, api, ["package:x"]);
		return true;
	});
	assert.equal(state().failed, false);
	assert.equal(state().branch, "dev");
	assert.deepEqual(calls, [[true, false], [true, true]]);
	await store.set(runResourceUpdateQueueAtom, api, ["package:x"]);
	assert.equal(state().rows[0].status, "updated");
	assert.equal(state().rows[0].current, "2.0.0");
	assert.deepEqual(calls.at(-1), ["npm:fixture", true, "2.0.0"]);
});
