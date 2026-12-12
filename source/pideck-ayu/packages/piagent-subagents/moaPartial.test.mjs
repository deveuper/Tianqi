import assert from "node:assert/strict";
import test from "node:test";
import { createMoaDiscussionWorkflow, createMoaWorkflow } from "./moa.mjs";

const agents = { proposals: [{ agent: "a", label: "A", model: "p/a" }, { agent: "b", label: "B", model: "p/b" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" }, executor: { agent: "writer", label: "W" } };
const execute = (workflow, runs) => new (Object.getPrototypeOf(async function () {}).constructor)("runs", workflow.workflowScript)(runs);

test("failed proposal keeps its actual error, passes complete surviving evidence into one review/decision, and never loops or writes", async () => {
	const output = "FULL_SURVIVING_EVIDENCE\n".repeat(400) + "END_OF_COMPLETE_OUTPUT";
	for (const workflow of [createMoaWorkflow({ task: "inspect", agents }), createMoaDiscussionWorkflow({ task: "inspect", agents, rounds: -1, implement: true })]) {
		const calls = [];
		const result = await execute(workflow, {
			all: async () => [{ ok: false, output: "actual partial text", error: "actual grep ancestor timed out after 180000ms" }, { ok: true, output }],
			run: async (key, spec) => { calls.push({ key, ...spec }); assert.notEqual(spec.agent, "writer"); return { ok: true, output: spec.agent === "decision" ? JSON.stringify({ ready: true, reason: "fixture deliberately overconfident", decision: "fixture conclusion" }) : "review actual timeout and missing A; remaining evidence is partial" }; },
		});
		assert.equal(calls.length, 2); assert.equal(result.state, "partial");
		assert.equal(result.taskAcceptance, "missing-proposals-not-accepted");
		assert.ok(calls[0].task.includes(output) || calls[0].task.includes(JSON.stringify(output).slice(1, -1)), "review receives complete successful evidence, including JSON-escaped transcript text");
		assert.ok(calls[0].task.includes("actual grep ancestor timed out"));
		assert.ok(calls[1].task.includes("END_OF_COMPLETE_OUTPUT"), "decision retains original evidence");
		assert.equal(result.missingProposals.length, 1);
	}
});
