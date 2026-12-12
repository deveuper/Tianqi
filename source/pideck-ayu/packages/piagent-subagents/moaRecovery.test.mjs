import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm, symlink, open, unlink } from "node:fs/promises";
import { writeFileSync, renameSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { recoverMoaChildResults, readOwnedMoaStatus, MOA_RECOVERY_LIMITS } from "./moaRecovery.mjs";

async function fixture() {
	const root = await mkdtemp(path.join(tmpdir(), "moa-recovery-"));
	const runId = "12345678-1234-1234-1234-123456789012";
	const parentSessionId = "parent-fixture";
	const parentSessionFile = path.join(root, "sessions/parent.jsonl");
	const tempRoot = path.join(root, "runtime");
	const directory = path.join(tempRoot, "async-subagent-runs", runId);
	const childRoot = path.join(root, "sessions/parent", runId);
	await Promise.all([mkdir(directory, { recursive: true }), mkdir(childRoot, { recursive: true })]);
	await writeFile(parentSessionFile, JSON.stringify({ type: "session", id: parentSessionId }) + "\n");
	const child = path.join(childRoot, "child.jsonl");
	const output = "完整证据".repeat(3000) + "RECOVERY_TAIL";
	await writeFile(child, JSON.stringify({ type: "session", id: "child-fixture" }) + "\n" + JSON.stringify({ message: { role: "assistant", content: [{ type: "text", text: output }] } }) + "\n");
	const status = { runId, sessionId: parentSessionId, steps: [{ agent: "moa-final", status: "completed", sessionFile: child }] };
	const statusFile = path.join(directory, "status.json");
	await writeFile(statusFile, JSON.stringify(status));
	return { root, childRoot, child, status, statusFile, output, options: { directory, tempRoot, runId, parentSessionFile, parentSessionId } };
}

test("failed-run recovery preserves complete final output only from owned native child session", async () => {
	const f = await fixture();
	try { const results = await recoverMoaChildResults(f.options); assert.equal(results[0].output, f.output); assert.equal(results[0].sessionFile, f.child); } finally { await rm(f.root, { recursive: true, force: true }); }
});

test("owned progress reads close the Windows handle before upstream synchronous atomic status replacements", async () => {
	const f = await fixture(); let writes = 0; const errors = [];
	const writer = setInterval(() => {
		try { const temp = f.statusFile + ".fixture.tmp"; writeFileSync(temp, JSON.stringify({ ...f.status, update: ++writes })); renameSync(temp, f.statusFile); } catch (error) { errors.push(error.code); }
	}, 1);
	try {
		for (let i = 0; i < 80; i++) assert.equal((await readOwnedMoaStatus(f.options)).runId, f.options.runId);
		assert.ok(writes > 0); assert.deepEqual(errors, [], "the official sync writer must never wait for this same event loop to close an async read handle");
	} finally { clearInterval(writer); await rm(f.root, { recursive: true, force: true }); }
});

test("official slash-only parent planned path remains owned before Pi persists its first conversation", async () => {
	const f = await fixture();
	try {
		await unlink(f.options.parentSessionFile);
		await writeFile(f.statusFile, JSON.stringify({ ...f.status, sessionId: f.options.parentSessionFile }));
		assert.equal((await recoverMoaChildResults(f.options))[0].output, f.output);
	} finally { await rm(f.root, { recursive: true, force: true }); }
});

test("recovery denies outside child JSONL, directory junction escape and invalid native header", async () => {
	const f = await fixture();
	let junction;
	try {
		const outside = path.join(f.root, "outside"); await mkdir(outside);
		const leaked = path.join(outside, "fake-session.jsonl"); await writeFile(leaked, '{"type":"session","id":"fixture"}\n{"message":{"role":"assistant","content":[{"type":"text","text":"SYNTHETIC_SECRET"}]}}\n');
		for (const candidate of [leaked, path.join(f.childRoot, "junction/fake-session.jsonl")]) {
			if (path.dirname(candidate) === path.join(f.childRoot, "junction")) {
				await symlink(outside, path.dirname(candidate), "junction");
				junction = path.dirname(candidate);
			}
			await writeFile(f.statusFile, JSON.stringify({ ...f.status, steps: [{ agent: "moa-final", sessionFile: candidate }] }));
			const result = (await recoverMoaChildResults(f.options))[0]; assert.equal(result.output, ""); assert.equal(result.sessionFile, undefined); assert.match(result.recoveryError, /目录/);
		}
		await writeFile(f.child, '{"apiKey":"SYNTHETIC_SECRET"}\n'); await writeFile(f.statusFile, JSON.stringify(f.status));
		const result = (await recoverMoaChildResults(f.options))[0]; assert.match(result.recoveryError, /不是原生会话/); assert.equal(result.output, "");
	} finally { if (junction) await unlink(junction); await rm(f.root, { recursive: true, force: true }); }
});

test("recovery rejects redirected official job root, oversized status and excessive steps", async () => {
	const f = await fixture();
	let redirected = false;
	try {
		const handle = await open(f.statusFile, "w"); await handle.truncate(MOA_RECOVERY_LIMITS.statusBytes + 1); await handle.close();
		await assert.rejects(recoverMoaChildResults(f.options), /大小限制/);
		await writeFile(f.statusFile, JSON.stringify({ ...f.status, steps: Array(MOA_RECOVERY_LIMITS.steps + 1).fill({ agent: "fixture" }) }));
		await assert.rejects(recoverMoaChildResults(f.options), /数量限制/);
		const outside = path.join(f.root, "outside-job"); await mkdir(outside);
		await rm(f.options.directory, { recursive: true }); await symlink(outside, f.options.directory, "junction"); redirected = true;
		await assert.rejects(recoverMoaChildResults(f.options), /不属于当前官方运行/);
	} finally { if (redirected) await unlink(f.options.directory); await rm(f.root, { recursive: true, force: true }); }
});
