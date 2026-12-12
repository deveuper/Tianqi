import test from "node:test";
import assert from "node:assert/strict";
import {
	MOA_LIMITS,
	moaCompletionStatus,
	validateMoaRoleResult,
	parseStrictMoaJson,
	createMoaWorkflow,
	createMoaDiscussionWorkflow,
	createRoleDefinition,
	listUsableModels,
	parseMoaArgs,
	requestMoaRpc,
	validatePreference,
	updateMoaDefaultPreferences,
} from "./moa.mjs";

const roles = {
	proposalA: "moa-a-123456789abc",
	proposalB: "moa-b-123456789abc",
	reviewer: "moa-review-123456789abc",
	final: "moa-final-123456789abc",
};

test("incomplete terminal length and standalone pseudo tool text fail before any review or writer, preserving raw evidence", async () => {
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const raw = "complete recorded partial output".repeat(200) + "ORIGINAL_TAIL";
	for (const result of [{ ok: true, output: raw, results: [{ messages: [{ role: "assistant", stopReason: "length" }] }] }, { ok: true, output: "<tool_call><function=read_file></function></tool_call>" }]) {
		const validated = validateMoaRoleResult(result);
		assert.equal(validated.ok, false); assert.equal(validated.output, result.output);
		assert.equal(moaCompletionStatus({ state: "completed", success: true, results: [result] }), "failed");
		for (const workflow of [createMoaWorkflow({ task: "inspect project", agents: roles }), createMoaDiscussionWorkflow({ task: "inspect project", agents: { proposals: [{ agent: "a", label: "A" }, { agent: "b", label: "B" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" } } })]) {
			let subsequentCalls = 0;
			await assert.rejects(new AsyncFunction("runs", workflow.workflowScript)({ all: async () => [result, { ok: true, output: "complete other proposal" }], run: async () => { subsequentCalls++; return { ok: true, output: "must not run" }; } }), /MoA角色/);
			assert.equal(subsequentCalls, 0);
		}
	}
	const recovered = { ok: true, output: "valid final answer", results: [{ messages: [{ role: "assistant", stopReason: "length" }, { role: "assistant", stopReason: "stop" }] }], toolCount: 16 };
	assert.strictEqual(validateMoaRoleResult(recovered), recovered, "only terminal length fails; tool count alone is not a failure");
});

test("strict JSON validates the full text without rescuing fences, prose or partial output", () => {
	for (const raw of ["", "prefix {\"city\":\"北京\"}", "```json\n{\"city\":\"北京\"}\n```", "{\"city\":\"北京\"} suffix", "{\"ready\":true", "{} {}"])
		assert.throws(() => parseStrictMoaJson(raw), /JSON校验失败/);
	assert.deepEqual(parseStrictMoaJson(' \n{"city":"北京"}\n'), { city: "北京" });
	for (const invalid of [null, [], { ready: true }, { ready: "true", reason: "evidence", decision: "done" }, { ready: false, reason: "", decision: "done" }]) assert.throws(() => parseStrictMoaJson(JSON.stringify(invalid), true), /决策JSON校验失败/);
});

test("opt-in strict final output preserves raw JSON and rejects model success with extra prose", async () => {
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const raw = ` \n${JSON.stringify({ evidence: "x".repeat(12000) + "UNCUT_FINAL_TAIL" })}\n`;
	const runner = (output) => ({ all: async (items) => items.map(() => ({ ok: true, output: "full proposal" })), run: async (key) => ({ ok: true, output: key === "final" ? output : "full review" }) });
	const strict = createMoaWorkflow({ task: "Return JSON", agents: roles, strictJson: true });
	const result = await new AsyncFunction("runs", strict.workflowScript)(runner(raw));
	assert.equal(result.final.output, raw); assert.equal(result.outputContract.status, "validated"); assert.ok(result.final.value.evidence.endsWith("UNCUT_FINAL_TAIL"));
	await assert.rejects(new AsyncFunction("runs", strict.workflowScript)(runner(`A correct answer:\n${raw}`)), /JSON校验失败/);
	const natural = createMoaWorkflow({ task: "Natural explanation", agents: roles });
	assert.equal((await new AsyncFunction("runs", natural.workflowScript)(runner("explanation"))).final.output, "explanation");
	assert.equal(parseMoaArgs("--strict-json return one object").strictJson, true);
	assert.equal(parseMoaArgs("--strict-json return one object").task, "return one object");
});

test("bounded discussion rejects invalid control decisions before any writer can run", async () => {
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const agents = { proposals: [{ agent: "a", label: "A" }, { agent: "b", label: "B" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" }, executor: { agent: "writer", label: "W" } };
	let writerCalls = 0;
	const workflow = createMoaDiscussionWorkflow({ task: "Fix code", agents, rounds: 1, implement: true });
	await assert.rejects(new AsyncFunction("runs", workflow.workflowScript)({ all: async (items) => items.map(() => ({ ok: true, output: "evidence" })), run: async (key) => { if (key.includes("execution")) writerCalls++; return { ok: true, output: "unstructured decision" }; } }), /JSON校验失败/);
	assert.equal(writerCalls, 0);
});

test("one bounded implementation uses the post-write audit instead of stale pre-write acceptance", async () => {
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const agents = { proposals: [{ agent: "a", label: "A" }, { agent: "b", label: "B" }], reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" }, executor: { agent: "writer", label: "W" } };
	for (const ready of [true, false]) {
		let written = false; let children = 2;
		const workflow = createMoaDiscussionWorkflow({ task: "Fix code", agents, rounds: 1, implement: true, strictJson: true });
		const result = await new AsyncFunction("runs", workflow.workflowScript)({ all: async (items) => items.map(() => ({ ok: true, output: "evidence" })), run: async (key) => { children++; if (key.includes("execution")) { written = true; return { ok: true, output: "actual tool evidence" }; } if (key === "final-audit") { assert.equal(written, true); return { ok: true, output: JSON.stringify({ ready, reason: "post-write evidence", decision: "final audit" }) }; } return { ok: true, output: key.includes("decision") ? JSON.stringify({ ready: false, reason: "not yet implemented", decision: "write the change" }) : "review" }; } });
		assert.equal(children, 6); assert.equal(result.taskAcceptance, ready ? "decision-model-ready" : "round-limit-not-accepted"); assert.equal(result.final.value.ready, ready);
	}
});

test("MoA never labels a failed or missing-output child as completed because the runner returned", () => {
	for (const failure of [{ success: false }, { outputState: "absent" }, { status: "failed" }, { timedOut: true }, { contextOverflow: true }]) assert.equal(moaCompletionStatus({ success: true, state: "complete", results: [{ success: true }, failure] }), "failed");
	assert.equal(moaCompletionStatus({ state: "complete", success: false }), "failed");
	assert.equal(moaCompletionStatus({ state: "complete", success: true, results: [{ success: true, outputState: "present" }] }), "completed");
	assert.equal(moaCompletionStatus({ state: "stopped" }), "stopped");
	assert.equal(moaCompletionStatus({ state: "stopped", success: false, results: [{ success: false }] }), "stopped");
});

test("single and multi-round MoA relay long proposal, review, decision and execution tails intact", async () => {
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const proposal = "p".repeat(9000) + "PROPOSAL_TAIL_EVIDENCE";
	const review = "r".repeat(9000) + "REVIEW_TAIL_REQUIREMENT";
	const execution = "e".repeat(9000) + "EXECUTION_TAIL_RESULT";
	const decision = JSON.stringify({ ready: false, reason: "Review another round", decision: "d".repeat(9000) + "DECISION_TAIL_CONSTRAINT" });
	const agents = { proposals: [{ agent: roles.proposalA, label: "A" }, { agent: roles.proposalB, label: "B" }], reviewer: { agent: roles.reviewer, label: "R" }, final: { agent: roles.final, label: "D" }, executor: { agent: "moa-executor", label: "E" } };
	for (const options of [{ rounds: 1 }, { rounds: 2 }, { rounds: 2, implement: true }]) {
		let proposalRounds = 0;
		const workflow = createMoaDiscussionWorkflow({ task: "Preserve all evidence", agents, contextWindow: 8192, ...options });
		const runs = {
			all: async (tasks) => {
				if (proposalRounds++) { assert.ok(tasks.every((task) => task.task.includes("DECISION_TAIL_CONSTRAINT"))); assert.ok(tasks.every((task) => task.task.includes("REVIEW_TAIL_REQUIREMENT"))); }
				return tasks.map(() => ({ ok: true, output: proposal }));
			},
			run: async (key, input) => {
				if (key.includes("review")) { assert.ok(input.task.includes("PROPOSAL_TAIL_EVIDENCE")); return { ok: true, output: review }; }
				if (key === "final") { assert.ok(input.task.includes("PROPOSAL_TAIL_EVIDENCE")); assert.ok(input.task.includes("REVIEW_TAIL_REQUIREMENT")); return { ok: true, output: execution }; }
				if (key.includes("decision")) { assert.ok(input.task.includes("REVIEW_TAIL_REQUIREMENT")); return { ok: true, output: decision }; }
				if (key.includes("execution")) { assert.ok(input.task.includes("DECISION_TAIL_CONSTRAINT")); assert.ok(input.task.includes("REVIEW_TAIL_REQUIREMENT")); return { ok: true, output: execution }; }
				if (key.includes("audit")) { assert.ok(input.task.includes("EXECUTION_TAIL_RESULT")); return { ok: true, output: JSON.stringify({ ready: false, reason: review, decision: JSON.parse(decision).decision }) }; }
				assert.fail(`Unexpected stage ${key}`);
			},
		};
		const result = await new AsyncFunction("runs", workflow.workflowScript)(runs);
		assert.equal(proposalRounds, options.rounds);
		if (options.rounds === 1) { assert.equal(result.proposals[0], proposal); assert.equal(result.review, review); assert.equal(result.final.output, execution); }
		else { assert.equal(JSON.parse(result.decision).decision, JSON.parse(decision).decision); assert.equal(result.transcript.find((entry) => entry.phase === "discussion").messages[0].text, proposal); if (options.implement) assert.equal(result.execution, execution); }
	}
});

test("CLI settings preserve other desktop templates and scoped overrides, rejecting unknown or corrupt libraries", () => {
	const preferences = { final: { name: "主编", model: "p/a" } };
	const current = { schemaVersion: 2, defaultTemplateId: "writing", templates: [{ id: "writing", preferences: { old: true } }, { id: "frontend", preferences: { keep: true } }], projectOverrides: { project: { keep: true } }, sessionOverrides: { session: { keep: true } } };
	const updated = updateMoaDefaultPreferences(current, preferences);
	assert.deepEqual(updated.templates[0].preferences, preferences); assert.deepEqual(updated.templates[1], current.templates[1]);
	assert.deepEqual(updated.projectOverrides, current.projectOverrides); assert.deepEqual(updated.sessionOverrides, current.sessionOverrides);
	assert.deepEqual(current.templates[0].preferences, { old: true });
	for (const invalid of [null, [], { schemaVersion: 3 }, { schemaVersion: 2 }, { schemaVersion: 2, templates: [] }]) assert.throws(() => updateMoaDefaultPreferences(invalid, preferences), /原文件已保留/);
});

test("only currently available models with configured auth are selectable", () => {
	const registry = {
		getAvailable: () => [
			{ provider: "local", id: "no-auth", name: "No auth" },
			{ provider: "openai-compatible", id: "configured", name: "Configured" },
		],
		hasConfiguredAuth: (model) => model.id === "configured",
	};
	assert.deepEqual(listUsableModels(registry), [{
		key: "openai-compatible/configured",
		label: "openai-compatible/configured (Configured)",
	}]);
});

test("no-model fixture refuses role config instead of selecting catalog defaults", () => {
	const noModelRegistry = { getAvailable: () => [], hasConfiguredAuth: () => false };
	const usable = listUsableModels(noModelRegistry);
	assert.deepEqual(usable, []);
	assert.equal(validatePreference(undefined, usable).ok, false);
	assert.match(validatePreference(undefined, usable).error, /已认证模型/);
});

test("saved roles must still match available authenticated models", () => {
	const usable = [{ key: "provider/model-a", label: "Model A" }, { key: "provider/model-b", label: "Model B" }];
	const stale = { proposalA: "provider/model-a", proposalB: "provider/deleted", reviewer: "provider/model-a", final: "provider/model-a" };
	assert.equal(validatePreference(stale, usable).ok, false);
	const valid = { proposalA: "provider/model-a", proposalB: "provider/model-b", reviewer: "provider/model-a", final: "provider/model-a" };
	assert.deepEqual(validatePreference(valid, usable), { ok: true, roles: {
		proposals: [{ name: "方案一", model: "provider/model-a" }, { name: "方案二", model: "provider/model-b" }],
		reviewer: { name: "交叉互审", model: "provider/model-a" },
		final: { name: "决策者 / 汇总", model: "provider/model-a" },
	} });
	assert.match(validatePreference({ ...valid, proposalB: valid.proposalA }, usable).error, /需要使用不同的已认证模型/);
});

test("unbounded role count, names and model assignments are validated", () => {
	const usable = ["provider/a", "provider/b", "provider/c"].map((key) => ({ key, label: key }));
	const config = {
		proposals: [
			{ name: "研究员", model: "provider/a" },
			{ name: "架构师", model: "provider/b" },
			{ name: "安全审查", model: "provider/c" },
		],
		reviewer: { name: "互审组长", model: "provider/a" },
		final: { name: "决策者", model: "provider/b" },
	};
	assert.deepEqual(validatePreference(config, usable), { ok: true, roles: config });
	assert.match(validatePreference({ ...config, proposals: [{ name: "重复", model: "provider/a" }, { name: "重复", model: "provider/b" }] }, usable).error, /不能重复/);
	const manyRoles = Array.from({ length: 80 }, (_, index) => ({ name: `方案${index + 1}`, model: index % 2 ? "provider/b" : "provider/a" }));
	assert.equal(validatePreference({ ...config, proposals: manyRoles }, usable).ok, true);
});

test("slash command supports interactive setup and an explicit implementation switch", () => {
	assert.deepEqual(parseMoaArgs("config"), { command: "config" });
	assert.deepEqual(parseMoaArgs("analyze the login flow"), { command: "run", task: "analyze the login flow", implement: false });
	assert.deepEqual(parseMoaArgs("fix the login flow --implement"), { command: "run", task: "fix the login flow", implement: true });
	assert.deepEqual(parseMoaArgs("--rounds 2 --implement repair"), { command: "run", task: "repair", implement: true, rounds: 2 });
	assert.ok(Number.isNaN(parseMoaArgs("--rounds").rounds));
	const encoded = Buffer.from(JSON.stringify({ proposals: [] }), "utf8").toString("base64url");
	assert.ok(parseMoaArgs(`--config=${encoded}! task`).configError, "a malformed suffix must not be ignored");
});

test("discussion settings retain executor and bounded rounds without invalidating legacy profiles", () => {
	const usable = ["provider/a", "provider/b"].map((key) => ({ key, label: key }));
	const configured = { proposals: [{ name: "A", model: "provider/a" }, { name: "B", model: "provider/b" }], reviewer: { name: "Review", model: "provider/a" }, final: { name: "Decision", model: "provider/b" }, executor: { name: "Writer", model: "provider/a" }, rounds: 2 };
	assert.deepEqual(validatePreference(configured, usable), { ok: true, roles: configured });
	assert.equal(validatePreference({ ...configured, executor: { name: "A", model: "provider/a" } }, usable).ok, false);
	assert.equal(validatePreference({ ...configured, rounds: 999 }, usable).ok, true);
	assert.equal(validatePreference({ ...configured, rounds: -1, forceRounds: false }, usable).ok, true);
	assert.equal(validatePreference({ ...configured, rounds: 0 }, usable).ok, false);
	const emptyWriter = { ...configured, executor: { name: "Writer", model: "" } };
	assert.equal(validatePreference(emptyWriter, usable).ok, true);
	assert.equal(validatePreference(emptyWriter, usable, { requireExecutor: true }).ok, false);
	assert.equal(validatePreference({ ...configured, executor: { name: "Writer", model: "provider/removed-writer-model" } }, usable).ok, true, "unused writer authentication must not block a read-only discussion");
});

test("multi-round workflow carries real decisions forward and admits a separate concurrent writer only when authorized", async () => {
	const agents = { proposals: [{ agent: "proposal-a", label: "A", model: "p/a" }, { agent: "proposal-b", label: "B", model: "p/b" }], reviewer: { agent: "review", label: "Review", model: "p/a" }, final: { agent: "decision", label: "Decision", model: "p/b" }, executor: { agent: "writer", label: "Writer", model: "p/a" } };
	const workflow = createMoaDiscussionWorkflow({ task: "repair", agents, rounds: 2, implement: true });
	assert.equal(workflow.maxSubagentSpawnsPerRun, 15);
	let writerActive = false;
	let overlapped = false;
	const calls = [];
	const runs = {
		all: async (items) => { calls.push(...items); if (items[0].key.startsWith("r2-")) { overlapped = writerActive; assert.match(items[0].task, /上一轮决定：.*DECISION/); } return items.map(() => ({ ok: true, output: "proposal evidence" })); },
		run: (key, item) => {
			calls.push({ key, ...item });
			if (item.agent === "writer") { writerActive = true; return new Promise((resolve) => setTimeout(() => { writerActive = false; resolve({ ok: true, output: "writer evidence" }); }, 5)); }
			return Promise.resolve({ ok: true, output: item.agent === "decision" || key === "final-audit" ? JSON.stringify({ ready: key === "final-audit", reason: "actual evidence", decision: "DECISION" }) : "review evidence" });
		},
	};
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const result = await new AsyncFunction("runs", workflow.workflowScript)(runs);
	assert.equal(overlapped, true);
	assert.equal(result.rounds, 2);
	assert.equal(result.taskAcceptance, "decision-model-ready");
	assert.equal(calls.at(-1).key, "final-audit");
	assert.equal(calls.length, 11);
	calls.length = 0;
	const readOnly = createMoaDiscussionWorkflow({ task: "repair", agents, rounds: 2, implement: false });
	await new AsyncFunction("runs", readOnly.workflowScript)(runs);
	assert.equal(calls.some((call) => call.agent === "writer"), false, "an executor config must never grant implicit implementation authorization");
	assert.throws(() => createMoaDiscussionWorkflow({ task: "repair", agents, rounds: 0 }), /正整数或 -1/);
});

test("unlimited discussion stops on an explicit decision after twelve rounds and bounds retained context", async () => {
	const agents = { proposals: [{ agent: "a", label: "作者", model: "p/a" }, { agent: "b", label: "读者", model: "p/b" }], reviewer: { agent: "review", label: "编辑", model: "p/a" }, final: { agent: "decision", label: "主编", model: "p/b" } };
	const workflow = createMoaDiscussionWorkflow({ task: "审稿", agents, rounds: -1, timeoutMinutes: 0, tokenBudget: 0 });
	assert.equal(workflow.maxSubagentSpawnsPerRun, Number.MAX_SAFE_INTEGER); assert.equal(workflow.timeoutMs, undefined); assert.equal(workflow.usageBudget, undefined);
	let round = 0;
	const runs = { all: async (items) => { round++; return items.map(() => ({ ok: true, output: "证据" })); }, run: async (_key, item) => ({ ok: true, output: item.agent === "decision" ? JSON.stringify({ ready: round === 12, reason: "已满足交付条件", decision: "D" }) : "复审证据" }) };
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const result = await new AsyncFunction("runs", workflow.workflowScript)(runs);
	assert.equal(round, 12); assert.equal(result.rounds, 12); assert.equal(result.taskAcceptance, "decision-model-ready"); assert.equal(result.transcript.length, 32);
	const invalid = { ...runs, run: async () => ({ ok: true, output: "maybe done" }) };
	await assert.rejects(new AsyncFunction("runs", workflow.workflowScript)(invalid), /JSON校验失败/);
	await assert.rejects(new AsyncFunction("runs", workflow.workflowScript)({ ...runs, run: async () => ({ ok: true, output: JSON.stringify({ ready: true, reason: "evidence" }) }) }), /决策JSON校验失败/);
});

test("decision-driven implementation repeats after failed acceptance and reviews the current round's proposals", async () => {
	const agents = { proposals: [{ agent: "a", label: "创意", model: "p/a" }, { agent: "b", label: "文案", model: "p/b" }], reviewer: { agent: "review", label: "剪辑", model: "p/a" }, final: { agent: "decision", label: "导演", model: "p/b" }, executor: { agent: "writer", label: "制作", model: "p/a" } };
	const workflow = createMoaDiscussionWorkflow({ task: "视频", agents, rounds: 1, forceRounds: false, implement: true });
	let round = 0; let writers = 0; let acceptance = 0;
	const runs = { all: async (items) => { round++; return items.map(() => ({ ok: true, output: `第${round}轮提案证据` })); }, run: async (key, item) => { if (item.agent === "writer") writers++; if (key.endsWith("acceptance")) acceptance++; if (key.endsWith("-review")) assert.match(item.task, new RegExp(`第${round}轮提案证据`)); return { ok: true, output: item.agent === "decision" ? JSON.stringify({ ready: !key.endsWith("acceptance") || acceptance === 2, reason: "真实证据", decision: "继续修改" }) : "验证证据" }; } };
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	const result = await new AsyncFunction("runs", workflow.workflowScript)(runs);
	assert.equal(round, 2); assert.equal(writers, 2); assert.equal(acceptance, 2); assert.equal(result.taskAcceptance, "decision-model-ready");
	assert.match(createRoleDefinition("final", "p/a", false, "担任视频导演").systemPrompt, /担任视频导演/);
});

test("RPC timeout is explicit and removes its event listener", async () => {
	const handlers = new Map();
	const events = {
		on(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
		emit() {},
	};
	const reply = await requestMoaRpc(events, "spawn", {}, 5, "timeout-test");
	assert.equal(reply.success, false);
	assert.equal(reply.timedOut, true);
	assert.match(reply.error.message, /超时/);
	assert.equal(handlers.size, 0);
});

test("RPC reply is correlated to the request id and exposes upstream nested runId", async () => {
	const handlers = new Map();
	const events = {
		on(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
		emit(name, payload) {
			if (name === "subagents:rpc:v1:request") {
				const reply = handlers.get(`subagents:rpc:v1:reply:${payload.requestId}`);
				reply?.({ version: 1, requestId: payload.requestId, success: true, data: { details: { runId: "fixture-run-123", asyncId: "fixture-run-123" } } });
			}
		},
	};
	const reply = await requestMoaRpc(events, "spawn", { workflowScript: "return 1" }, 50, "nested-id-test");
	assert.equal(reply.success, true);
	assert.equal(reply.data.details.runId, "fixture-run-123");
	assert.equal(handlers.size, 0);
});

test("ordinary roles are tool-level read-only; only explicit final implement role gets edits and shell", () => {
	for (const role of ["proposalA", "proposalB", "reviewer", "final"]) {
		const definition = createRoleDefinition(role, "provider/model", false);
		assert.deepEqual(definition.tools, ["read", "grep", "find", "ls"]);
		assert.equal(definition.defaultContext, "fresh");
	}
	const final = createRoleDefinition("final", "provider/model", true);
	assert.deepEqual(final.tools, ["read", "grep", "find", "ls", "write", "edit", "bash"]);
	assert.equal(createRoleDefinition("reviewer", "provider/model", true).tools.includes("edit"), false);
});

test("proposal synthesis has no tools; post-implementation audit keeps the original read-only reviewer", async () => {
	assert.deepEqual(createRoleDefinition("synthesis", "provider/model", true, "核对边界", "off").tools, []);
	const agents = { proposals: [{ agent: "a", label: "A" }, { agent: "b", label: "B" }], synthesis: { agent: "synth", label: "方案互审" }, reviewer: { agent: "review", label: "R" }, final: { agent: "decision", label: "D" }, executor: { agent: "writer", label: "W" } };
	const calls = [];
	const workflow = createMoaDiscussionWorkflow({ task: "fix a function", agents, implement: true, strictJson: true });
	const result = await new (Object.getPrototypeOf(async function () {}).constructor)("runs", workflow.workflowScript)({ all: async (items) => items.map(() => ({ ok: true, output: "complete proposal evidence" })), run: async (key, spec) => { calls.push({ key, ...spec }); return { ok: true, output: key.includes("decision") || key === "final-audit" ? JSON.stringify({ ready: key === "final-audit", reason: "actual evidence", decision: "minimal repair" }) : "complete evidence" }; } });
	assert.equal(calls.find((call) => call.key.endsWith("-review")).agent, "synth");
	assert.match(calls.find((call) => call.key.endsWith("-review")).task, /complete proposal evidence/);
	assert.equal(calls.find((call) => call.key === "final-audit").agent, "review");
	assert.equal(result.taskAcceptance, "decision-model-ready");
});

test("workflow keeps legacy preferences working with two proposal lanes and one final stage", () => {
	const workflow = createMoaWorkflow({ task: "inspect this project", agents: roles });
	assert.match(workflow.workflowScript, /await checkedRuns\.all\(proposalRoles\.map/);
	assert.match(workflow.workflowScript, /cross-review/);
	assert.match(workflow.workflowScript, /决策者 \/ 汇总/);
	assert.equal((workflow.workflowScript.match(/agent:/g) ?? []).length, 2);
	assert.equal(workflow.maxSubagentSpawnsPerRun, 4);
	assert.equal(workflow.globalConcurrencyLimit, 2);
	assert.equal(workflow.timeoutMs, 15 * 60 * 1000);
	assert.equal(workflow.usageBudget.tokens.hard, 60000);
	assert.doesNotMatch(workflow.workflowScript, /\.slice\(/);
	assert.match(workflow.workflowScript, /taskAcceptance: "not-verified-by-orchestration"/);
	assert.equal(MOA_LIMITS.maxConcurrent, 2);
});

test("workflow creates one lane per configured proposal and identifies reviewer and decision maker", () => {
	const workflow = createMoaWorkflow({ task: "review the design", agents: {
		proposals: [
			{ agent: "moa-researcher", label: "研究员", model: "provider/a" },
			{ agent: "moa-architect", label: "架构师", model: "provider/b" },
			{ agent: "moa-security", label: "安全审查", model: "provider/c" },
		],
		reviewer: { agent: "moa-reviewer", label: "互审组长", model: "provider/a" },
		final: { agent: "moa-decision", label: "决策者", model: "provider/b" },
	} });
	assert.match(workflow.workflowScript, /"研究员","架构师","安全审查"/);
	assert.match(workflow.workflowScript, /"互审组长"/);
	assert.match(workflow.workflowScript, /"决策者"/);
	assert.equal(workflow.maxSubagentSpawnsPerRun, 5);
	assert.equal(workflow.globalConcurrencyLimit, 2);
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	assert.doesNotThrow(() => new AsyncFunction("runs", workflow.workflowScript));
});

test("proposal fan-out overrides Pi's default 64-child ceiling without cutting role evidence", () => {
	const proposals = Array.from({ length: 80 }, (_, index) => ({
		agent: `moa-role-${index + 1}`,
		label: `分析角色 ${index + 1}`,
		model: `provider/model-${index % 2}`,
	}));
	const workflow = createMoaWorkflow({ task: "inspect", agents: {
		proposals,
		reviewer: { agent: "moa-reviewer", label: "互审", model: "provider/model-0" },
		final: { agent: "moa-decision", label: "决策者", model: "provider/model-1" },
	}, contextWindow: 8192 });
	assert.equal(workflow.maxSubagentSpawnsPerRun, 82);
	assert.doesNotMatch(workflow.workflowScript, /proposalLimit|\.slice\(/);
	const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
	assert.doesNotThrow(() => new AsyncFunction("runs", workflow.workflowScript));
});

test("explicit implementation changes only the final-stage task and rejects oversized/untrusted role IDs", () => {
	const workflow = createMoaWorkflow({ task: "write a patch", agents: roles, implement: true });
	assert.match(workflow.workflowScript, /决策者 \/ 汇总 \/ 执行/);
	assert.match(workflow.workflowScript, /按用户任务实施/);
	assert.throws(() => createMoaWorkflow({ task: "x".repeat(MOA_LIMITS.maxTaskChars + 1), agents: roles }), /65536/);
	assert.throws(() => createMoaWorkflow({ task: "task", agents: { ...roles, reviewer: `x"); globalThis.pwned = 1; //` } }), /角色代理配置无效/);
});
