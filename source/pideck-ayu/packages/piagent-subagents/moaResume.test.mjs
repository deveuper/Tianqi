import assert from "node:assert/strict";
import test from "node:test";
import { createMoaDiscussionWorkflow, createMoaWorkflow, parseMoaArgs, readMoaCheckpoint } from "./moa.mjs";

const agents = { proposals: [{ agent: "proposal-a", label: "A" }, { agent: "proposal-b", label: "B" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" } };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = (workflow, runs, emit) => new AsyncFunction("runs", "emit", workflow.workflowScript)(runs, emit);

test("prepare commands cannot start a workflow without a concrete objective", () => {
	for (const command of ["", "开始", "start", "run", "准备运行 MOA", "--rounds -1 开始", "--config=eyJwcm9wb3NhbHMiOltdfQ 开始", "--implement"]) assert.equal(parseMoaArgs(command).command, "prepare");
	assert.equal(parseMoaArgs("检查登录流程并提出修复").command, "run");
	assert.equal(parseMoaArgs("pause").command, "pause");
	assert.equal(parseMoaArgs("resume").command, "resume");
});

test("paused workflow reuses completed proposals and retries only unfinished stages", async () => {
	let checkpoint;
	const first = createMoaWorkflow({ task: "inspect project", agents });
	await assert.rejects(execute(first, { all: async (items) => items.map((item) => ({ ok: true, output: `${item.agent} complete evidence` })), run: async () => { throw new Error("cancelled current child"); } }, (value) => { checkpoint = structuredClone(value); }), /cancelled/);
	assert.ok(checkpoint?.completed);
	let proposalRequests = 0;
	const completed = await execute(createMoaWorkflow({ task: "inspect project", agents, checkpoint }), { all: async () => { proposalRequests++; throw new Error("completed proposals repeated"); }, run: async () => ({ ok: true, output: "reviewed evidence" }) }, () => {});
	assert.equal(proposalRequests, 0);
	assert.equal(completed.workflowOutcome, "final-child-succeeded");
});

test("unlimited discussion resumes at the saved round without repeating a completed round", async () => {
	let checkpoint;
	const initial = createMoaDiscussionWorkflow({ task: "inspect project", agents, rounds: -1, tokenBudget: 0 });
	await assert.rejects(execute(initial, { all: async (items) => {
		if (items[0].key.startsWith("r2-")) throw new Error("cancelled next round");
		return items.map(() => ({ ok: true, output: "full evidence from round one" }));
	}, run: async (key) => ({ ok: true, output: key.includes("decision") ? JSON.stringify({ ready: false, reason: "needs another round", decision: "continue with full evidence" }) : "round one review evidence" }) }, (value) => { checkpoint = structuredClone(value); }), /cancelled/);
	assert.equal(checkpoint?.round, 2);
	const calls = [];
	const result = await execute(createMoaDiscussionWorkflow({ task: "inspect project", agents, rounds: -1, tokenBudget: 0, checkpoint }), { all: async (items) => {
		calls.push(...items.map((item) => item.key));
		assert.ok(items.every((item) => item.task.includes("continue with full evidence") && item.task.includes("round one review evidence")));
		return items.map(() => ({ ok: true, output: "new evidence" }));
	}, run: async (key) => { calls.push(key); return { ok: true, output: key.includes("decision") ? JSON.stringify({ ready: true, reason: "complete evidence", decision: "deliver" }) : "new review" }; } }, () => {});
	assert.ok(calls.every((key) => key.startsWith("r2-")));
	assert.equal(result.rounds, 2);
	assert.equal(result.taskAcceptance, "decision-model-ready");
});

test("resuming a paused audit does not repeat the completed authorized writer", async () => {
	let checkpoint;
	const configured = { ...agents, executor: { agent: "writer", label: "W" } };
	const initial = createMoaDiscussionWorkflow({ task: "implement and verify project", agents: configured, implement: true, rounds: -1, tokenBudget: 0 });
	await assert.rejects(execute(initial, {
		all: async (items) => items.map(() => ({ ok: true, output: "proposal evidence" })),
		run: async (key) => {
			if (key.endsWith("-audit")) throw new Error("cancelled audit");
			return { ok: true, output: key.endsWith("-decision") ? JSON.stringify({ ready: true, reason: "implementation ready for audit", decision: "implement" }) : key.endsWith("-execution") ? "writer changed and verified files" : "review evidence" };
		},
	}, (value) => { checkpoint = structuredClone(value); }), /cancelled audit/);
	assert.equal(checkpoint.completed["r1-execution"].output, "writer changed and verified files");
	const calls = [];
	const result = await execute(createMoaDiscussionWorkflow({ task: "implement and verify project", agents: configured, implement: true, rounds: -1, tokenBudget: 0, checkpoint: readMoaCheckpoint(checkpoint) }), {
		all: async () => { throw new Error("completed proposals repeated"); },
		run: async (key, spec) => {
			calls.push(key); assert.ok(spec.task.includes("writer changed and verified files"));
			return { ok: true, output: key.endsWith("-acceptance") ? JSON.stringify({ ready: true, reason: "actual audit passed", decision: "deliver" }) : "actual audit evidence" };
		},
	}, () => {});
	assert.deepEqual(calls, ["r1-audit", "r1-acceptance"]);
	assert.equal(result.taskAcceptance, "decision-model-ready");
});

test("checkpoint loader rejects malformed or untrusted stage keys", () => {
	const valid = { v: 1, round: 1, previousDecision: "", previousReview: "", completed: {} };
	assert.deepEqual(readMoaCheckpoint(valid), valid);
	for (const value of [null, { ...valid, round: 0 }, { ...valid, completed: { unknown: { ok: true, output: "unsafe" } } }, { ...valid, completed: { "r1-execution": { ok: false, output: "unfinished" } } }, { ...valid, pendingExecution: { key: "r1-execution", spec: { agent: "writer" } } }]) assert.throws(() => readMoaCheckpoint(value), /MoA/);
});
