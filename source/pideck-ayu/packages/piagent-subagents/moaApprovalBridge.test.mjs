import assert from "node:assert/strict";
import net from "node:net";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { createMoaApprovalBridge } from "./moaApprovalBridge.mjs";

async function fixture(select) {
	const root = await mkdtemp(path.join(tmpdir(), "moa-approval-")); const runId = randomUUID();
	const parentSessionId = "parent-fixture", parentSessionFile = path.join(root, "sessions/parent.jsonl"), tempRoot = path.join(root, "runtime"), directory = path.join(tempRoot, "async-subagent-runs", runId), childSessionFile = path.join(root, "sessions/parent", runId, "child.jsonl");
	await Promise.all([mkdir(directory, { recursive: true }), mkdir(path.dirname(childSessionFile), { recursive: true })]);
	await writeFile(parentSessionFile, '{"type":"session","id":"parent-fixture"}\n');
	const input = { command: "fixture-node-check" };
	await writeFile(childSessionFile, JSON.stringify({ type: "session", id: "child-fixture" }) + "\n" + JSON.stringify({ message: { role: "assistant", content: ["call-fixture", "call-second"].map((id) => ({ type: "toolCall", id, name: "bash", arguments: input })) } }) + "\n");
	await writeFile(path.join(directory, "status.json"), JSON.stringify({ runId, sessionId: parentSessionId, state: "running", steps: [{ agent: "moa-exec", status: "running", sessionFile: childSessionFile }] }));
	let current = true; let prompts = 0;
	const bridge = await createMoaApprovalBridge({ parentSessionId, parentSessionFile, tempRoot, agents: new Set(["moa-exec"]), writableAgents: new Set(["moa-exec"]), current: () => current, getRunId: () => runId, select: async (...args) => { prompts++; return select(...args); } });
	const packet = { version: 1, token: process.env.PIAGENT_MOA_APPROVAL_TOKEN, nonce: randomUUID(), parentSessionId, childSessionId: "child-fixture", childSessionFile, toolCallId: "call-fixture", tool: "bash", input, level: "标准" };
	const requestRaw = (payload) => new Promise((resolve, reject) => { const socket = net.connect(bridge.pipe); let data = ""; socket.on("connect", () => socket.write(JSON.stringify(payload) + "\n")); socket.on("data", (chunk) => data += chunk); socket.on("error", reject); socket.on("close", () => { try { resolve(data ? JSON.parse(data) : { allowed: false }); } catch (error) { reject(error); } }); });
	const request = (changes = {}) => requestRaw({ ...packet, nonce: randomUUID(), ...changes });
	const disconnectRequest = () => { const socket = net.connect(bridge.pipe); socket.on("error", () => {}); socket.on("connect", () => socket.write(JSON.stringify(packet) + "\n")); return socket; };
	return { root, bridge, request, requestRaw, disconnectRequest, prompts: () => prompts, revoke: () => { current = false; } };
}

test("run-local pipe authenticates actual native child tool, rejects forged args, wrong token and replay", async () => {
	const f = await fixture(() => "允许执行");
	try {
		for (const malformed of [null, [], 1, true, "malformed"]) assert.equal((await f.requestRaw(malformed)).allowed, false);
		assert.equal((await f.request({ token: "0".repeat(64) })).allowed, false);
		assert.equal((await f.request({ input: { command: "different-unapproved-command" } })).allowed, false);
		assert.equal((await f.request({ parentToolCallId: "outer-codemode" })).allowed, false);
		assert.equal(f.prompts(), 0);
		assert.equal((await f.request()).allowed, true); assert.equal(f.prompts(), 1);
		assert.equal((await f.request()).allowed, false); assert.equal(f.prompts(), 1);
	} finally { f.bridge.close(); await rm(f.root, { recursive: true, force: true }); }
});

test("child disconnect cancels its approval dialog and other actual child calls remain usable", async () => {
	let first = true; let signal;
	const f = await fixture((_title, _options, settings) => {
		if (!first) return "允许执行"; first = false; signal = settings.signal;
		return new Promise((resolve) => settings.signal.addEventListener("abort", () => resolve("允许执行"), { once: true }));
	});
	try {
		const socket = f.disconnectRequest();
		while (!f.prompts()) await new Promise((resolve) => setTimeout(resolve, 10));
		socket.destroy();
		while (!signal.aborted) await new Promise((resolve) => setTimeout(resolve, 10));
		assert.equal(signal.aborted, true);
		assert.equal((await f.request({ toolCallId: "call-second" })).allowed, true);
	} finally { f.bridge.close(); await rm(f.root, { recursive: true, force: true }); }
});

test("late parent approval after session revocation cannot execute the child tool", async () => {
	let approve; const pending = new Promise((resolve) => { approve = resolve; });
	const f = await fixture(() => pending);
	try {
		const reply = f.request();
		while (!f.prompts()) await new Promise((resolve) => setTimeout(resolve, 10));
		f.revoke(); approve("允许执行");
		assert.equal((await reply).allowed, false);
	} finally { f.bridge.close(); await rm(f.root, { recursive: true, force: true }); }
});
