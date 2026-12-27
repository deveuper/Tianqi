import test from "node:test";
import assert from "node:assert/strict";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { sessionOverview, pendingSessionRequests } = loadTsCommonJs("src/renderer/src/utils/sessionOverview.ts", {
	stubs: { "../i18n": { t: (key) => key } },
});
const record = { id: "s", projectId: "p", filePath: "/session.jsonl", projectPath: "/project", model: { modelId: "default", provider: "base" } };
const project = { id: "p", path: "/new", referenceFolders: ["/reference"] };
const runtime = { projectId: "p", agentId: "agent", runtimeGeneration: 3, status: "running", cwd: "/live", state: {
	modelName: "Fast", contextPercent: 0, contextWindow: 400, contextTokens: 100, isExecutingTool: true, executingToolName: "read",
	todos: [{ status: "completed" }, { status: "pending" }],
} };

test("overview uses live working directory and session reference folders, coalescing duplicate paths", () => {
	const view = sessionOverview({ ...record, workspace: { path: "/main", referenceFolders: ["/sample", "/live", "/sample"] } }, project, runtime, true);
	assert.equal(view.path, "/live");
	assert.deepEqual([...view.references], ["/sample"]);
	assert.equal(view.sessionFile, "/session.jsonl");
	assert.equal(view.model, "Fast");
	assert.equal(view.provider, undefined);
	assert.equal(view.context, 25);
	assert.equal(view.tool, "read");
	assert.equal(view.todo.done, 1);
	assert.equal(view.todo.total, 2);
});

test("detached or foreign runtimes cannot contribute live progress, missing data is not treated as zero", () => {
	for (const rt of [undefined, { ...runtime, status: "closed" }, { ...runtime, projectId: "other" }, { ...runtime, status: "detached" }]) {
		const view = sessionOverview(record, project, rt, true);
		assert.equal(view.path, "/project");
		assert.equal(view.tool, undefined);
		assert.equal(view.model, "default");
		assert.equal(view.context, undefined);
		assert.equal(view.todo, undefined);
	}
	assert.equal(sessionOverview(record, project, { ...runtime, state: { contextPercent: 0 } }, true).context, 0);
});

test("LAN hides every local path, anonymous sessions have no file link", () => {
	const remote = sessionOverview(record, project, runtime, false);
	assert.equal(remote.path, undefined);
	assert.equal(remote.sessionFile, undefined);
	assert.equal(remote.references.length, 0);
	assert.equal(sessionOverview({ ...record, noSession: true }, project, runtime, true).sessionFile, undefined);
});

test("pending badge excludes terminal requests and previous runtime generations", () => {
	const ui = { agentId: "agent", runtimeGeneration: 3, requests: [{status: "pending"}, {status: "completed"}, {status: "cancelled"}, {status: "responding"}] };
	assert.equal(pendingSessionRequests(runtime, ui), 1);
	assert.equal(pendingSessionRequests({ ...runtime, status: "closed" }, ui), 0);
	assert.equal(pendingSessionRequests(runtime, {...ui, agentId: "replaced"}), 0);
	assert.equal(pendingSessionRequests(runtime, {...ui, runtimeGeneration: 2}), 0);
	assert.equal(pendingSessionRequests(runtime, undefined), 0);
});
