import { open, realpath } from "node:fs/promises";
import { openSync, fstatSync, readFileSync, closeSync } from "node:fs";
import path from "node:path";
import { validateMoaRoleResult } from "./moa.mjs";

export const MOA_RECOVERY_LIMITS = Object.freeze({ statusBytes: 4 * 1024 * 1024, sessionBytes: 64 * 1024 * 1024, lineBytes: 16 * 1024 * 1024, steps: 4096 });

function within(root, candidate) {
	const relative = path.relative(root, candidate);
	return relative !== "" && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative);
}

async function canonicalParentLocation(file) {
	if (!path.isAbsolute(file) || path.extname(file).toLowerCase() !== ".jsonl") throw new Error("MoA父会话路径无效");
	const location = path.join(await realpath(path.dirname(file)), path.basename(file));
	try { if ((await realpath(file)) !== location) throw new Error("MoA父会话文件不能重定向"); }
	catch (error) { if (error.code !== "ENOENT") throw error; }
	// A slash command before the first conversational message has a planned
	// native session path; official Pi deliberately persists that file lazily.
	return location;
}

async function trustedFile(file, root, limit) {
	if (!path.isAbsolute(file)) throw new Error("MoA恢复路径必须为绝对路径");
	const [canonicalRoot, canonicalFile] = await Promise.all([realpath(root), realpath(file)]);
	if (!within(canonicalRoot, canonicalFile)) throw new Error("MoA恢复路径超出当前官方运行目录");
	const handle = await open(canonicalFile, "r");
	try {
		const stat = await handle.stat();
		if (!stat.isFile() || stat.size > limit) throw new Error("MoA恢复原文件超出大小限制；原始文件仍保留，未截断摘要");
		return handle;
	} catch (error) { await handle.close(); throw error; }
}

/** Recover only the official job and this parent/run's native session artifacts. */
export async function readOwnedMoaStatus({ directory, tempRoot, runId, parentSessionId, parentSessionFile }) {
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(runId)) throw new Error("MoA恢复运行标识无效");
	const expectedDirectory = path.join(tempRoot, "async-subagent-runs", runId);
	const canonicalTemp = await realpath(tempRoot);
	const canonicalExpected = path.join(canonicalTemp, "async-subagent-runs", runId);
	if ((await realpath(directory)) !== canonicalExpected || (await realpath(expectedDirectory)) !== canonicalExpected) throw new Error("MoA恢复目录不属于当前官方运行");
	const canonicalStatus = await realpath(path.join(directory, "status.json"));
	if (!within(canonicalExpected, canonicalStatus)) throw new Error("MoA恢复路径超出当前官方运行目录");
	// The upstream writer uses renameSync in this same process. On Windows an
	// awaited open file handle can prevent replacement while synchronous retries
	// block the very callback that would close it. Read this bounded JSON and close
	// its handle in one uninterrupted turn; ownership checks remain below.
	const statusHandle = openSync(canonicalStatus, "r");
	let status;
	try {
		const stat = fstatSync(statusHandle);
		if (!stat.isFile() || stat.size > MOA_RECOVERY_LIMITS.statusBytes) throw new Error("MoA恢复原文件超出大小限制；原始文件仍保留，未截断摘要");
		const text = readFileSync(statusHandle, "utf8");
		if (Buffer.byteLength(text) > MOA_RECOVERY_LIMITS.statusBytes) throw new Error("MoA恢复原文件超出大小限制；原始文件仍保留，未截断摘要");
		status = JSON.parse(text);
	} finally { closeSync(statusHandle); }
	let ownerMatches = status.sessionId === parentSessionId;
	// Official 1.0.3 uses the persisted parent's canonical session file as its
	// status owner key; native session UUID remains the lifecycle identity.
	if (!ownerMatches && typeof status.sessionId === "string" && path.isAbsolute(status.sessionId) && parentSessionFile) ownerMatches = (await canonicalParentLocation(status.sessionId)) === (await canonicalParentLocation(parentSessionFile));
	if (status.runId !== runId || !ownerMatches || !Array.isArray(status.steps)) throw new Error("MoA恢复子会话状态身份不匹配");
	if (status.steps.length > MOA_RECOVERY_LIMITS.steps) throw new Error("MoA恢复步骤超出数量限制；原始文件仍保留");
	return status;
}

export async function ownedMoaChildSessionPath({ sessionFile, parentSessionFile, runId }) {
	if (!/^[a-zA-Z0-9_-]{1,128}$/.test(runId)) throw new Error("MoA原生子运行标识无效");
	const canonicalParent = await canonicalParentLocation(parentSessionFile);
	const sessionRoot = path.join(path.dirname(canonicalParent), path.basename(canonicalParent, ".jsonl"), runId);
	if ((await realpath(sessionRoot)) !== sessionRoot) throw new Error("MoA原生子会话目录不能重定向");
	if (path.extname(sessionFile).toLowerCase() !== ".jsonl") throw new Error("MoA恢复只读取原生子会话JSONL");
	const canonical = await realpath(sessionFile);
	if (!within(sessionRoot, canonical)) throw new Error("MoA原生子会话路径超出当前子运行目录");
	return canonical;
}

export async function readOwnedMoaSession({ sessionFile, parentSessionFile, runId }) {
	sessionFile = await ownedMoaChildSessionPath({ sessionFile, parentSessionFile, runId });
	const canonicalParent = await canonicalParentLocation(parentSessionFile);
	const sessionRoot = path.join(path.dirname(canonicalParent), path.basename(canonicalParent, ".jsonl"), runId);
	const handle = await trustedFile(sessionFile, sessionRoot, MOA_RECOVERY_LIMITS.sessionBytes);
	try {
		let pending = Buffer.alloc(0); let header; let assistant; let bytes = 0;
		for await (const chunk of handle.createReadStream({ autoClose: false })) {
			bytes += chunk.length;
			if (bytes > MOA_RECOVERY_LIMITS.sessionBytes) throw new Error("MoA恢复原文件超出大小限制；原始文件仍保留，未截断摘要");
			pending = Buffer.concat([pending, chunk]);
			let newline;
			while ((newline = pending.indexOf(10)) >= 0) {
				if (newline > MOA_RECOVERY_LIMITS.lineBytes) throw new Error("MoA恢复行超出大小限制；未截断原文");
				const line = pending.subarray(0, newline).toString("utf8").trim(); pending = pending.subarray(newline + 1);
				if (!line) continue;
				const entry = JSON.parse(line);
				if (!header) { header = entry; if (entry.type !== "session" || typeof entry.id !== "string") throw new Error("MoA恢复文件不是原生会话"); }
				if (entry.message?.role === "assistant") assistant = entry.message;
			}
			if (pending.length > MOA_RECOVERY_LIMITS.lineBytes) throw new Error("MoA恢复行超出大小限制；未截断原文");
		}
		if (pending.toString("utf8").trim()) throw new Error("MoA恢复会话末行未完整落盘；原始文件保留");
		const output = Array.isArray(assistant?.content) ? assistant.content.filter((part) => part.type === "text" && typeof part.text === "string").map((part) => part.text).join("") : "";
		return { header, assistant, output };
	} finally { await handle.close(); }
}

export async function recoverMoaChildResults(options) {
	const { parentSessionFile, runId } = options;
	const status = await readOwnedMoaStatus(options);
	const results = [];
	for (const [index, step] of status.steps.entries()) {
		if (!step || typeof step !== "object" || typeof step.agent !== "string") throw new Error("MoA恢复步骤格式无效");
		let output = "";
		let recoveryError;
		let sessionFile;
		let stopReason;
		if (typeof step.sessionFile === "string") {
			try {
				const native = await readOwnedMoaSession({ sessionFile: step.sessionFile, parentSessionFile, runId: step.runId ?? runId });
				output = native.output;
				stopReason = native.assistant?.stopReason;
				sessionFile = step.sessionFile;
			} catch (error) { output = ""; recoveryError = error instanceof Error ? error.message : String(error); }
		}
		results.push(validateMoaRoleResult({ ...step, index, output, sessionFile, ...(stopReason ? { stopReason } : {}), ...(recoveryError ? { recoveryError } : {}) }));
	}
	return results;
}
