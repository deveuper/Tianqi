import assert from "node:assert/strict";
import test from "node:test";
import { createMoaDiscussionWorkflow, createMoaWorkflow, parseMoaArgs, readMoaCheckpoint, restorePausedMoa } from "./moa.mjs";

const agents = { proposals: [{ agent: "proposal-a", label: "A" }, { agent: "proposal-b", label: "B" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" } };
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const execute = (workflow, runs, emit) => new AsyncFunction("runs", "emit", workflow.workflowScript)(runs, emit);

test("workflow dispatch preserves literal runs. references in tasks and role metadata", async () => {
	const task = "inspect runs.json and runs.run without mutation";
	const roles = { ...agents, proposals: [{ ...agents.proposals[0], label: "runs.all", model: "runs.local/alpha" }, agents.proposals[1]] };
	for (const rounds of [1, 2]) {
		const requests = [];
		const result = await execute(createMoaDiscussionWorkflow({ task, agents: roles, rounds }), {
			all: async (items) => {
				requests.push(...items);
				return items.map(() => ({ ok: true, output: "proposal evidence" }));
			},
			run: async (key, spec) => {
				requests.push(spec);
				return { ok: true, output: key.endsWith("-decision") ? JSON.stringify({ ready: true, reason: "checked", decision: "deliver" }) : "reviewed" };
			},
		});
		assert.equal(result.workflowOutcome, "final-child-succeeded");
		assert.equal(requests.length, 4);
		for (const request of requests) assert.ok(request.task.includes(task), request.task);
		assert.ok(requests[0].label.includes("runs.all"));
		for (const request of requests.slice(2)) assert.ok(request.task.includes("runs.local/alpha"));
	}
});

test("prepare commands cannot start a workflow without a concrete objective", () => {
	for (const command of ["", "开始", "start", "run", "准备运行 MOA", "--rounds -1 开始", "--config=eyJwcm9wb3NhbHMiOltdfQ 开始", "--implement"]) assert.equal(parseMoaArgs(command).command, "prepare");
	assert.equal(parseMoaArgs("检查登录流程并提出修复").command, "run");
	assert.equal(parseMoaArgs("pause").command, "pause");
	assert.equal(parseMoaArgs("resume").command, "resume");
});

const snapshot = { runId: "parent", rounds: 1, implement: false, roles: agents.proposals.map(({ agent, label }) => ({ agent, name: label, kind: "proposal" })) };
const nativeProposal = { parentWorkflowRunId: "parent", runId: "child-a", sessionFile: "session.jsonl", agent: "proposal-a", workflowKey: "proposal-1", status: "completed", stopReason: "stop", output: "original A evidence" };

test("pausing midway through runs.all resumes only missing proposals and relays both results", async () => {
	for (const [rounds, round, workflowKey] of [[1, 1, "proposal-1"], [3, 2, "r2-proposal-0"]]) {
		const saved = { v: 1, round, previousDecision: "", previousReview: "", completed: {} };
		const { checkpoint, previews } = restorePausedMoa(saved, [{ ...nativeProposal, workflowKey }], { ...snapshot, rounds });
		assert.deepEqual(saved.completed, {});
		assert.deepEqual(previews, ["A [completed]：original A evidence"]);
		const result = await execute(createMoaDiscussionWorkflow({ task: "inspect", agents, rounds, checkpoint }), {
			all: async (items) => {
				assert.deepEqual(items.map((item) => item.agent), ["proposal-b"]);
				return [{ ok: true, output: "retried B evidence" }];
			},
			run: async (key, spec) => {
				assert.match(spec.task, /original A evidence/);
				assert.match(spec.task, /retried B evidence/);
				return { ok: true, output: key.endsWith("-decision") ? JSON.stringify({ ready: true, reason: "done", decision: "deliver" }) : "review" };
			},
		});
		assert.equal(result.workflowOutcome, "final-child-succeeded");
	}
});

test("pause recovery never replaces emitted results or reuses foreign, stale or incomplete proposals", () => {
	const saved = { v: 1, round: 1, previousDecision: "", previousReview: "", completed: {} };
	for (const changes of [
		{ parentWorkflowRunId: "other" }, { agent: "proposal-b" }, { agent: "foreign" }, { sessionFile: undefined },
		{ workflowKey: "r1-proposal-0" }, { status: "stopped" }, { stopReason: "length" }, { stopReason: undefined },
		{ output: "<tool_call>fake</tool_call>" }, { output: " " }, { recoveryError: "untrusted path" }, { timedOut: true },
	]) assert.deepEqual(restorePausedMoa(saved, [{ ...nativeProposal, ...changes }], snapshot), { checkpoint: saved, previews: [] });
	const stale = restorePausedMoa({ ...saved, round: 2 }, [{ ...nativeProposal, workflowKey: "r1-proposal-0" }], { ...snapshot, rounds: -1 });
	assert.deepEqual(stale.checkpoint.completed, {});
	const existing = { ...saved, completed: { "proposal-1": { ok: true, output: "already emitted" } } };
	assert.deepEqual(restorePausedMoa(existing, [nativeProposal], snapshot).checkpoint, existing);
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

const writer = { agent: "writer", label: "W", kind: "executor" };
const writable = { ...snapshot, implement: true, rounds: 3, roles: [...snapshot.roles, writer] };
const pending = { key: "r2-execution", spec: { agent: writer.agent, phase: "execution", task: "approved implementation" } };
const executing = { v: 1, round: 2, previousDecision: "", previousReview: "", completed: {}, pendingExecution: pending };

test("pending work is bound to the active implementation role, phase and round", () => {
	for (const owner of [{ ...writable, implement: false }, { ...writable, roles: snapshot.roles }]) {
		assert.throws(() => restorePausedMoa(executing, [], owner), /MoA/);
	}
	for (const change of [
		{ spec: { ...pending.spec, agent: "proposal-a" } }, { spec: { ...pending.spec, phase: "review" } },
		{ key: "r3-execution" }, { key: "r0-execution" },
	]) assert.throws(() => restorePausedMoa({ ...executing, pendingExecution: { ...pending, ...change } }, [], writable), /MoA/);
	assert.throws(() => restorePausedMoa({ ...executing, round: 4 }, [], writable), /MoA/);
	assert.throws(() => restorePausedMoa({ ...executing, round: 2 }, [], { ...writable, rounds: 1 }), /MoA/);
	for (const round of [2, 3]) {
		const restored = restorePausedMoa({ ...executing, round }, [], writable);
		assert.deepEqual(restored.checkpoint.pendingExecution, pending);
	}
});

test("read-only discussion refuses pending execution even when passed a checkpoint directly", () => {
	assert.throws(() => createMoaDiscussionWorkflow({ task: "inspect", agents, rounds: 3, checkpoint: executing }), /MoA/);
});

test("resuming final audit after the fixed round limit preserves the count without repeating the writer", async () => {
	const options = { task: "implement", agents: { ...agents, executor: writer }, implement: true, rounds: 2 };
	let saved;
	await assert.rejects(execute(createMoaDiscussionWorkflow(options), {
		all: async (items) => items.map(() => ({ ok: true, output: "proposal" })),
		run: async (key) => {
			if (key === "final-audit") throw new Error("paused before final audit");
			return { ok: true, output: key.endsWith("-decision") ? JSON.stringify({ ready: false, reason: "verify", decision: "implement" }) : key };
		},
	}, (value) => { saved = structuredClone(value); }), /paused before final audit/);
	assert.equal(saved.round, 3);
	const { checkpoint } = restorePausedMoa(saved, [], { ...writable, rounds: 2 });
	const calls = [];
	const result = await execute(createMoaDiscussionWorkflow({ ...options, checkpoint }), {
		all: async () => assert.fail("repeated proposals"),
		run: async (key, spec) => {
			calls.push(key);
			assert.match(spec.task, /r2-execution/);
			return { ok: true, output: JSON.stringify({ ready: true, reason: "audited", decision: "deliver" }) };
		},
	});
	assert.deepEqual(calls, ["final-audit"]);
	assert.equal(result.rounds, 2);
	assert.deepEqual(result.transcript.map((entry) => entry.round), [2, 2]);
});

test("checkpoint loader rejects malformed or untrusted stage keys", () => {
	const valid = { v: 1, round: 1, previousDecision: "", previousReview: "", completed: {} };
	assert.deepEqual(readMoaCheckpoint(valid), valid);
	for (const value of [null, { ...valid, round: 0 }, { ...valid, completed: { unknown: { ok: true, output: "unsafe" } } }, { ...valid, completed: { "r1-execution": { ok: false, output: "unfinished" } } }, { ...valid, pendingExecution: { key: "r1-execution", spec: { agent: "writer" } } }]) assert.throws(() => readMoaCheckpoint(value), /MoA/);
});
