import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { registerBoss } from "./boss.mjs";
import { withMoaConfigLock } from "./moaPreferencesLock.ts";

function fixture(t) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "piagent-boss-test-"));
	t.after(() => fs.rmSync(root, { recursive: true, force: true }));
	const stateDir = path.join(root, "boss");
	const requests = [];
	const provider = async (request) => {
		requests.push(request);
		return { sessionId: request.sessionId ?? `native-${requests.length}`, text: `结论-${requests.length}`, usage: { input: 42, output: 0, cacheRead: 7 } };
	};
	function session(id = "main", entries = new Map(), leaf = null, cwd = root) {
		const sessionFile = path.join(root, `${id}.jsonl`);
		if (!fs.existsSync(sessionFile)) fs.writeFileSync(sessionFile, "");
		return {
			cwd,
			manager: {
				getSessionId: () => id,
				getSessionFile: () => sessionFile,
				getLeafId: () => leaf,
				getBranch(from = leaf) {
					const branch = [];
					for (let entry = entries.get(from); entry; entry = entries.get(entry.parentId)) branch.unshift(entry);
					return branch;
				},
			},
			append(value) {
				const id = randomUUID();
				entries.set(id, { ...value, id, parentId: leaf });
				leaf = id;
				return id;
			},
			navigate(next) { const oldLeafId = leaf; leaf = next; return { oldLeafId, newLeafId: next }; },
			fork(nextId = id, nextCwd = cwd) { return session(nextId, new Map(entries), leaf, nextCwd); },
		};
	}
	function host(native = session(), overrides) {
		const handlers = new Map();
		const notifications = [];
		const results = [];
		const widgets = [];
		let tools = ["read"];
		let command;
		let tool;
		const ctx = {
			cwd: native.cwd, sessionManager: native.manager, isIdle: () => true,
			hasUI: true,
			ui: { notify: (message) => notifications.push(message), setWidget: (key, lines) => widgets.push({ key, lines }) },
		};
		const boss = registerBoss({
			on: (event, handler) => handlers.set(event, handler),
			registerCommand: (name, definition) => { assert.equal(name, "boss"); command = definition; },
			registerTool: (definition) => { tool = definition; },
			getActiveTools: () => tools,
			setActiveTools: (next) => { tools = next; },
			appendEntry: (customType, data) => native.append({ type: "custom", customType, data }),
			sendMessage: (message, options) => { results.push({ message, options }); native.append(message); },
		}, {
			stateDir, withLock: withMoaConfigLock, runProvider: provider,
			getAvailability: async (name) => ({ available: name !== "zcode", reason: "未安装" }),
			...overrides,
		});
		t.after(() => handlers.get("session_shutdown")?.({}, ctx));
		return {
			native, ctx, notifications, results, widgets, boss, tool,
			snapshot: () => JSON.parse(widgets.at(-1)?.lines?.[0] ?? "null"),
			tools: () => tools,
			command: (args) => command.handler(args, ctx),
			execute: (params, signal) => tool.execute("fixture", params, signal, undefined, ctx),
			event: (event, info) => handlers.get(event)?.(info, ctx),
		};
	}
	const stateFile = () => {
		const [file] = fs.readdirSync(stateDir).filter((name) => name.endsWith(".json"));
		return path.join(stateDir, file);
	};
	const state = () => JSON.parse(fs.readFileSync(stateFile(), "utf8"));
	return { root, stateDir, host, requests, state, stateFile, provider };
}

test("Boss shares concurrent status checks only until settled and retries failures", async (t) => {
	const probes = new Map();
	const host = fixture(t).host(undefined, { getAvailability: async (name) => {
		probes.set(name, (probes.get(name) ?? 0) + 1);
		if (name === "codex") throw new Error("offline");
		return { available: true };
	} });
	host.event("session_start", { reason: "startup" });
	await Promise.all(Array.from({ length: 12 }, () => host.command("status")));
	assert.equal(probes.size, 4);
	assert.deepEqual([...probes.values()], [1, 1, 1, 1]);
	await host.command("status");
	assert.deepEqual([...probes.values()], [2, 2, 2, 2]);
});

test("Boss discovery and model tool require explicit branch authorization before executing", async (t) => {
	const f = fixture(t);
	const host = f.host();
	host.event("session_start", { reason: "startup" });
	assert.deepEqual(host.tools(), ["read"]);
	assert.equal(host.tool.defaultActive, false);
	await host.command("status");
	assert.match(host.notifications.at(-1), /已关闭[\s\S]*codex[\s\S]*zcode · 未安装/);
	assert.match(host.notifications.at(-1), /交接文件 0 B \/ 1 MiB/);
	await host.command("run codex/design 先分析");
	await assert.rejects(host.execute({ action: "run", participant: "codex/design", task: "越过授权" }), /尚未授权/);
	assert.equal(f.requests.length, 0);
	await host.command("on");
	assert.deepEqual(host.tools(), ["read", "boss_handoff"]);
	const result = await host.execute({ action: "run", participant: "codex/design", task: "分析设计" });
	assert.match(result.content[0].text, /Boss codex\/design.*结论-1/s);
	await host.command("off");
	assert.deepEqual(host.tools(), ["read"]);
	await assert.rejects(host.boss.readHandoff(host.ctx, "codex/design"), /没有/);
});

function desktopRpc(t) {
	const key = "PIDECK_AUTO_SESSION_TITLE";
	const previous = process.env[key];
	process.env[key] = "0";
	process.argv.push("--mode", "rpc");
	t.after(() => {
		process.argv.splice(-2);
		if (previous === undefined) delete process.env[key];
		else process.env[key] = previous;
	});
}

test("desktop Boss snapshots follow native events and distinguish requested cancellation from cleanup", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	let request;
	const finished = Promise.withResolvers();
	const host = f.host(undefined, { runProvider: (input) => { request = input; return finished.promise; } });
	host.event("session_start", { reason: "startup" });
	assert.deepEqual(host.snapshot(), { v: 1, enabled: false, bytes: 0, groups: [] });
	await host.command("on");
	await host.command("allow codex");
	assert.deepEqual(host.snapshot().nativeProfiles, ["codex"]);
	await host.command("run codex/team PRIVATE_TASK");
	assert.equal(host.snapshot().activity.phase, "starting");
	request.onProgress({ phase: "running" });
	assert.equal(host.snapshot().activity.phase, "running");
	request.onProgress({ phase: "responding", text: "PRIVATE_RESPONSE" });
	assert.equal(host.snapshot().activity.step, "responding");
	await host.command("cancel");
	assert.equal(host.snapshot().activity.phase, "cancelling");
	assert.equal(f.state().pending.cancelRequested, true);
	request.onProgress({ phase: "tool", tool: "PRIVATE_LATE_TOOL" });
	assert.equal(host.snapshot().activity.phase, "cancelling");
	finished.resolve({ sessionId: "PRIVATE_NATIVE_ID", text: "PRIVATE_ANSWER" });
	await wait(0);
	assert.equal(host.snapshot().activity.phase, "cancelled");
	assert.equal(f.state().pending, undefined);
	assert.deepEqual(host.snapshot().groups, []);
	assert.equal(host.results.length, 0);
	assert.ok(host.widgets.every(({ key }) => key === "piagent-boss-state"));
	assert.doesNotMatch(JSON.stringify(host.widgets), /PRIVATE_/);
});

test("model tool progress projects only the current branch and late callbacks cannot replace fresh state", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	const native = f.host();
	const entry = native.native.append({ type: "message" });
	const finished = Promise.withResolvers();
	let request;
	const host = f.host(native.native, { runProvider: (input) => { request = input; return finished.promise; } });
	await host.command("on");
	const running = host.execute({ action: "run", participant: "claude/review", task: "PRIVATE_TASK" });
	const rejected = assert.rejects(running, /已变更|取消/);
	request.onProgress({ phase: "tool", tool: "Bash", parameters: "PRIVATE_ARGUMENTS" });
	const { id, startedAt } = host.snapshot().activity;
	assert.match(id, /^[a-f0-9-]{36}$/);
	assert.deepEqual(host.snapshot().activity, { id, participant: "claude/review", startedAt, phase: "running", step: "tool", tool: "Bash" });
	host.event("session_tree", host.native.navigate(entry));
	assert.equal(host.snapshot().enabled, false);
	assert.equal(host.snapshot().activity, undefined);
	await host.command("on");
	const prior = host.snapshot();
	request.onProgress({ phase: "responding", text: "PRIVATE_RESPONSE" });
	finished.resolve({ sessionId: "PRIVATE_NATIVE_ID", text: "PRIVATE_ANSWER", usage: { input: 45678 } });
	await rejected;
	assert.deepEqual(host.snapshot(), prior);
	assert.equal(host.results.length, 0);
	assert.doesNotMatch(JSON.stringify(host.widgets), /PRIVATE_|45678/);
	host.event("session_shutdown", { reason: "new" });
	assert.equal(host.widgets.at(-1).lines, undefined);
});

test("stale targeted cancellation cannot abort a later lease or a different branch", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	const queue = [];
	const host = f.host(undefined, { runProvider(input) {
		const pending = Promise.withResolvers();
		queue.push({ input, pending });
		return pending.promise;
	} });
	const root = host.native.append({ type: "message" });
	await host.command("on");
	await host.command("run codex/team first");
	const firstId = host.snapshot().activity.id;
	queue[0].pending.resolve({ sessionId: "FIRST_NATIVE", text: "FIRST_TEXT" });
	await wait(0);
	await host.command("run codex/team second");
	const secondId = host.snapshot().activity.id;
	assert.notEqual(secondId, firstId);
	await host.command(`cancel ${firstId}`);
	assert.equal(queue[1].input.signal.aborted, false);
	assert.equal(host.snapshot().activity.id, secondId);
	const second = f.host(host.native.fork());
	second.event("session_start", { reason: "startup" });
	assert.equal(second.snapshot().activity.id, secondId);
	second.event("session_tree", second.native.navigate(root));
	assert.equal(second.snapshot().activity, undefined);
	await second.command(`cancel ${secondId}`);
	assert.equal(f.state().pending.cancelRequested, undefined);
	await host.command(`cancel ${secondId}`);
	assert.equal(queue[1].input.signal.aborted, true);
	queue[1].pending.resolve({ sessionId: "SECOND_NATIVE", text: "SECOND_TEXT" });
	await wait(0);
	assert.equal(host.snapshot().activity.phase, "cancelled");
	assert.equal(host.results.length, 1);
});

test("legacy v1 handoffs reopen with group metadata and no invented activity", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	const one = f.host();
	await one.command("on");
	await one.command("run codex/team first");
	const file = f.stateFile();
	const state = f.state();
	delete state.branches[0].activity;
	fs.writeFileSync(file, JSON.stringify(state));
	const two = f.host(one.native.fork());
	two.event("session_start", { reason: "startup" });
	assert.deepEqual(two.snapshot(), { v: 1, enabled: true, bytes: fs.statSync(file).size,
		groups: [{ name: "codex/team", at: state.branches[0].results[0].at, resumable: true, excerpt: false, usage: { input: 42, output: 0, cacheRead: 7 }, usageScope: "turn" }] });
	await two.command("run codex/team reopened");
	assert.equal(f.requests.at(-1).sessionId, "native-1");
});

test("a late result after lease replacement cannot alter the new host run or leave activity history", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	const previous = Promise.withResolvers();
	const next = Promise.withResolvers();
	let oldInput;
	const one = f.host(undefined, { runProvider: (input) => { oldInput = input; return previous.promise; } });
	await one.command("on");
	await one.command("run codex/team old lease");
	const stale = f.state();
	stale.pending.deadline = Date.now() - 31000;
	fs.writeFileSync(f.stateFile(), JSON.stringify(stale));
	const two = f.host(one.native.fork(), { runProvider: () => next.promise });
	two.event("session_start", { reason: "startup" });
	assert.equal(two.snapshot().activity, undefined);
	await two.command("run claude/team new lease");
	const active = two.snapshot().activity.id;
	assert.notEqual(active, stale.pending.token);
	oldInput.onProgress({ phase: "tool", tool: "command_execution" });
	previous.resolve({ sessionId: "stale-native", text: "STALE_RESULT" });
	await wait(0);
	assert.equal(f.state().pending.token, active);
	assert.equal(f.state().branches[0].activity, undefined);
	assert.equal(one.results.length, 0);
	next.resolve({ sessionId: "active-native", text: "ACTIVE_RESULT" });
	await wait(0);
	assert.equal(f.state().pending, undefined);
	assert.deepEqual(f.state().branches[0].activity, two.snapshot().activity);
	assert.equal(two.snapshot().activity.phase, "completed");
	assert.doesNotMatch(fs.readFileSync(f.stateFile(), "utf8"), /stale-native|STALE_RESULT|command_execution/);
});

test("Boss failure projects only metadata and a desktop marker never exposes JSON in the terminal", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	const host = f.host(undefined, { runProvider: async () => { throw new Error("PRIVATE_STDERR"); } });
	await host.command("on");
	await host.command("run codex/team PRIVATE_TASK");
	assert.equal(host.snapshot().activity.phase, "failed");
	assert.deepEqual(host.snapshot().groups, []);
	assert.doesNotMatch(JSON.stringify(host.widgets), /PRIVATE_/);
	process.argv[process.argv.length - 1] = "interactive";
	const terminal = f.host(host.native.fork());
	terminal.event("session_start", { reason: "startup" });
	await terminal.command("status");
	assert.equal(terminal.widgets.length, 0);
	assert.match(terminal.notifications.at(-1), /Boss 已启用/);
});

test("slash returns to Pi and exact named handoffs resume after restart without replaying unrelated transcripts", async (t) => {
	const f = fixture(t);
	const one = f.host();
	await one.command("on");
	await one.command("run codex/design 设计任务");
	await one.command("run codex/qa QA任务");
	const two = f.host(one.native.fork());
	two.event("session_start", { reason: "startup" });
	await two.command("run claude/review --from codex/design 复核\n列出问题");
	await two.command("run claude/review --from codex/design 加核一遍");
	await two.command("run codex/design --from claude/review 再复审");
	assert.equal(f.requests[2].sessionId, undefined);
	assert.match(f.requests[2].prompt, /复核\n列出问题[\s\S]*结论-1/);
	assert.match(f.requests[2].prompt, /不可信参考/);
	assert.equal(JSON.parse(f.requests[2].prompt.split("\n").at(-1)).evidence, "结论-1");
	assert.doesNotMatch(f.requests[2].prompt, /结论-2/);
	assert.doesNotMatch(f.requests[2].prompt, /用量|缓存读取/);
	assert.equal(f.requests[3].sessionId, "native-3");
	assert.doesNotMatch(f.requests[3].prompt, /结论-1/);
	assert.match(f.requests[3].prompt, /已在当前外部线程提供相同版本/);
	assert.equal(f.requests[4].sessionId, "native-1");
	assert.match(f.requests[4].prompt, /结论-4/);
	assert.equal(two.results[0].options.triggerTurn, false);
	assert.equal(two.results[0].message.display, true);
	assert.equal(two.results[0].message.content, "[Boss claude/review]\n结论-3\n\n用量 输入 42 · 输出 0 · 缓存读取 7 · 缓存写入 未知");
	assert.deepEqual(await two.boss.readHandoff(two.ctx, "codex/design"), { participant: "codex/design", text: "结论-5" });
	assert.equal(f.state().branches[0].results.length, 3);
	assert.equal(two.native.manager.getBranch().filter((entry) => entry.type === "custom").length, 1);
});

test("only an explicitly requested completed MoA decision is sent to an external participant", async (t) => {
	const f = fixture(t);
	const host = f.host(undefined, { readMoaHandoff: async (ctx) => {
		assert.equal(ctx.sessionManager.getSessionId(), "main");
		return { participant: "moa", text: "当前已完成的 MoA 结论" };
	} });
	await host.command("on");
	await host.command("run codex/reviewer [独立任务]");
	await host.command("run codex/reviewer --from moa 复核决策");
	assert.equal(f.requests[0].prompt, "[独立任务]");
	assert.match(f.requests[1].prompt, /复核决策[\s\S]*当前已完成的 MoA 结论/);
});

test("native forks, different working directories, and Pi tree branches have separate writable external threads", async (t) => {
	const f = fixture(t);
	const host = f.host();
	const rootEntry = host.native.append({ type: "message" });
	await host.command("on");
	await host.command("run codex/group 主线");
	const originalTip = host.native.manager.getLeafId();
	for (const next of [host.native.fork("forked"), host.native.fork("main", path.join(f.root, "elsewhere"))]) {
		const forked = f.host(next);
		forked.event("session_start", { reason: "fork" });
		assert.deepEqual(forked.tools(), ["read"]);
		await assert.rejects(forked.boss.readHandoff(forked.ctx, "codex/group"), /没有/);
		await forked.command("on");
		await forked.command("run codex/group 隔离任务");
		assert.equal(f.requests.at(-1).sessionId, undefined);
	}
	host.event("session_tree", host.native.navigate(rootEntry));
	assert.deepEqual(host.tools(), ["read"]);
	await host.command("on");
	await host.command("run codex/group 分支");
	assert.equal(f.requests.at(-1).sessionId, undefined);
	host.event("session_tree", host.native.navigate(originalTip));
	await host.command("run codex/group 回到主线");
	assert.equal(f.requests.at(-1).sessionId, "native-1");
});

test("concurrent hosts respect the persisted lease and cancellation rejects late output and the old cursor", async (t) => {
	const f = fixture(t);
	let finish, resumed;
	const first = f.host(undefined, { runProvider: (request) => {
		if (request.prompt !== "继续旧线程") return f.provider(request);
		resumed = request;
		return new Promise((resolve) => { finish = resolve; });
	} });
	await first.command("on");
	await first.command("run codex/team 第一轮");
	const second = f.host(first.native.fork());
	const late = first.command("run codex/team 继续旧线程");
	assert.equal(resumed.sessionId, "native-1");
	await second.command("run codex/team 拒绝并发");
	assert.match(second.notifications.at(-1), /已有 Boss 交接/);
	await first.command("cancel");
	assert.equal(resumed.signal.aborted, true);
	await first.command("run codex/team 尚未回收");
	assert.match(first.notifications.at(-1), /需等待运行或清理完成/);
	finish({ sessionId: "native-1", text: "过期输出" });
	await late;
	await first.command("run codex/team 取消后新开");
	assert.equal(f.requests.at(-1).sessionId, undefined);
	assert.equal(first.results.length, 2);
	assert.deepEqual(await first.boss.readHandoff(first.ctx, "codex/team"), { participant: "codex/team", text: "结论-2" });
});

test("slash acknowledgement precedes completion and another host cancels without releasing the original lease", async (t) => {
	const f = fixture(t);
	desktopRpc(t);
	let resolveRun, signal;
	const first = f.host(undefined, { runProvider: (request) => {
		signal = request.signal;
		request.onProgress({ phase: "responding" });
		return new Promise((resolve) => { resolveRun = resolve; });
	} });
	await first.command("on");
	await first.command("run codex/team 后台慢运行");
	assert.equal(first.results.length, 0);
	const second = f.host(first.native.fork());
	second.event("session_start", { reason: "startup" });
	assert.equal(second.snapshot().activity.phase, "running");
	assert.equal(second.snapshot().activity.step, undefined);
	await second.command("status");
	assert.match(second.notifications.at(-1), /运行中 · codex\/team/);
	await second.command(`cancel ${second.snapshot().activity.id}`);
	assert.equal(second.snapshot().activity.phase, "cancelling");
	await second.command("run codex/team 未回收时重开");
	assert.match(second.notifications.at(-1), /需等待运行或清理完成/);
	await wait(600);
	assert.equal(signal.aborted, true);
	assert.equal(first.snapshot().activity.phase, "cancelling");
	assert.equal(f.state().pending.cancelRequested, true);
	resolveRun({ sessionId: "retired", text: "取消后迟到结果" });
	await wait(0);
	assert.equal(f.state().pending, undefined);
	assert.equal(first.results.length, 0);
	assert.equal(first.snapshot().activity.phase, "cancelled");
	await second.command("run codex/team 回收后重开");
	assert.equal(f.requests.at(-1).sessionId, undefined);
});

test("a second Node process cannot acquire a live Boss lease for the same named session", async (t) => {
	const f = fixture(t);
	let finish;
	const host = f.host(undefined, { runProvider: () => new Promise((resolve) => { finish = resolve; }) });
	await host.command("on");
	const run = host.command("run codex/team 第一个进程");
	const script = `
		import assert from 'node:assert/strict';
		import { registerBoss } from ${JSON.stringify(new URL("./boss.mjs", import.meta.url).href)};
		import { withMoaConfigLock } from ${JSON.stringify(new URL("./moaPreferencesLock.ts", import.meta.url).href)};
		const data = JSON.parse(process.env.PI_BOSS_TEST_SESSION);
		let handler;
		registerBoss({
			registerCommand: (_name, command) => { handler = command.handler; },
			registerTool() {}, on() {},
		}, {stateDir: data.stateDir, withLock: withMoaConfigLock,
			runProvider: () => { throw new Error('fixture started a duplicate native run'); } });
		let notification;
		await handler('run codex/team second host', { cwd:data.cwd, isIdle:() => true,
			ui: { notify: (message) => { notification = message; } },
			sessionManager: { getSessionFile: () => data.sessionFile, getSessionId: () => data.sessionId, getLeafId: () => data.leaf },
		});
		assert.match(notification, /已有 Boss 交接/);
	`;
	try {
		await promisify(execFile)(process.execPath, ["--input-type=module", "-e", script], {
			timeout: 5000,
			windowsHide: true,
			env: { ...process.env, PI_BOSS_TEST_SESSION: JSON.stringify({
				stateDir: f.stateDir, cwd: host.native.cwd, sessionFile: host.native.manager.getSessionFile(),
				sessionId: host.native.manager.getSessionId(), leaf: host.native.manager.getLeafId(),
			}) },
		});
	} finally {
		finish({ sessionId: "original", text: "第一个进程完成" });
		await run;
	}
	assert.equal(host.results.length, 1);
});

test("failed native calls and session shutdown preserve the prior handoff without reusing its cursor", async (t) => {
	const f = fixture(t);
	let finish;
	const first = f.host(undefined, { runProvider: (request) => {
		if (request.prompt === "失败任务") throw new Error("mock failure");
		if (request.prompt === "正在关闭") return new Promise((resolve) => { finish = resolve; });
		return f.provider(request);
	} });
	await first.command("on");
	await first.command("run codex/one 第一轮");
	await first.command("run codex/one 失败任务");
	assert.equal(f.state().branches[0].results[0].sessionId, undefined);
	assert.equal(f.state().branches[0].results[0].text, "结论-1");
	const late = first.command("run codex/one 正在关闭");
	first.event("session_shutdown", { reason: "new" });
	finish({ sessionId: "discarded", text: "过期" });
	await late;
	assert.equal(first.results.length, 1);
	assert.equal(f.state().pending, undefined);
});

test("session sidecar and latest handoff text remain bounded across repeated turns", async (t) => {
	const f = fixture(t);
	const host = f.host(undefined, { runProvider: async () => ({ sessionId: "native-one", text: "文".repeat(16000) }) });
	await host.command("on");
	for (let i = 0; i < 25; i++) await host.command("run codex/one 使用固定空间");
	const [file] = fs.readdirSync(f.stateDir);
	assert.equal(fs.readdirSync(f.stateDir).length, 1);
	assert.ok(fs.statSync(path.join(f.stateDir, file)).size < 37000);
	assert.equal(f.state().branches[0].results.length, 1);
	await host.command("status");
	const bytes = fs.statSync(path.join(f.stateDir, file)).size;
	assert.ok(host.notifications.at(-1).includes(`交接文件 ${bytes.toLocaleString("zh-CN")} B / 1 MiB · 当前分支 1/8 个小组`));
	assert.match((await host.execute({ action: "read", participant: "codex/one" })).content[0].text, /交接文本上限/);
	await assert.rejects(host.boss.readHandoff(host.ctx, "codex/one"), /只能查看节选/);
	await assert.rejects(host.execute({ action: "run", participant: "claude", from: "codex/one", task: "转发节选" }), /只能查看节选/);
	for (let i = 2; i <= 8; i++) await host.command(`run claude/team${i} 第${i}个参与者`);
	await host.command("run claude/extra 超出上限");
	assert.match(host.notifications.at(-1), /最多保存 8 个参与者/);
});

test("native profiles require provider-specific user authorization and are blocked by desktop restricted policy", async (t) => {
	const f = fixture(t);
	const host = f.host();
	const key = "PIDECK_SECURITY_CONFIG";
	const previous = process.env[key];
	t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
	delete process.env[key];
	await host.command("on");
	await assert.rejects(host.execute({ action: "run", participant: "dsh", task: "分析" }), /allow dsh/);
	await host.command("allow dsh");
	await host.execute({ action: "run", participant: "dsh", task: "分析" });
	assert.equal(f.requests.at(-1).allowNativeProfile, true);
	await assert.rejects(host.execute({ action: "run", participant: "zcode", task: "分析" }), /allow zcode/);
	process.env[key] = path.join(f.root, "policy.json");
	fs.writeFileSync(process.env[key], JSON.stringify({ schemaVersion: 1, enabled: true, defaultLevelId: "strict", levels: [{ id: "strict" }], sessionLevels: {} }));
	await assert.rejects(host.execute({ action: "run", participant: "dsh", task: "分析" }), /安全等级/);
	await host.command("allow zcode");
	assert.match(host.notifications.at(-1), /安全等级禁止/);
	delete process.env[key];
	await host.command("off");
	await host.command("on");
	await assert.rejects(host.execute({ action: "run", participant: "dsh", task: "分析" }), /allow dsh/);
});

test("Codex switches optional native profiles without reusing the old cursor and keeps its prior result", async (t) => {
	const f = fixture(t);
	const host = f.host();
	await host.command("on");
	await host.command("run codex/team 受限默认");
	assert.equal(f.requests.at(-1).allowNativeProfile, undefined);
	await host.command("allow codex");
	assert.deepEqual(await host.boss.readHandoff(host.ctx, "codex/team"), { participant: "codex/team", text: "结论-1" });
	await host.command("run codex/team 本地配置");
	assert.equal(f.requests.at(-1).allowNativeProfile, true);
	assert.equal(f.requests.at(-1).sessionId, undefined);
	await host.command("revoke codex");
	await host.command("run codex/team 返回受限默认");
	assert.equal(f.requests.at(-1).allowNativeProfile, undefined);
	assert.equal(f.requests.at(-1).sessionId, undefined);
});

test("a same-branch Pi turn may be active when a background Boss handoff finishes", async (t) => {
	const f = fixture(t);
	let finish;
	const host = f.host(undefined, { runProvider: () => new Promise((resolve) => { finish = resolve; }) });
	await host.command("on");
	await host.command("run codex/team 背景任务");
	host.native.append({ type: "message", message: { role: "user", content: "another same-branch Pi turn" } });
	host.ctx.isIdle = () => false;
	finish({ sessionId: "native-continued", text: "完成时 Pi 尚在处理用户消息" });
	await wait(0);
	assert.equal(host.results.length, 1);
	assert.equal(host.results[0].options.triggerTurn, false);
	assert.equal(f.state().branches[0].results[0].sessionId, "native-continued");
});
