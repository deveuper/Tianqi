import net from "node:net";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { readOwnedMoaSession, readOwnedMoaStatus } from "./moaRecovery.mjs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEYS = ["PIAGENT_MOA_APPROVAL_PIPE", "PIAGENT_MOA_APPROVAL_TOKEN", "PIAGENT_MOA_APPROVAL_PARENT_SESSION", "PI_SUBAGENT_PARENT_SESSION"];
const canonicalJson = (value) => JSON.stringify(value, (_key, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map((key) => [key, item[key]])) : item);

/** A run-local authenticated named pipe. It delegates a single actual child tool
 * confirmation to the existing parent's UI; it never grants a tool capability. */
export async function createMoaApprovalBridge({ parentSessionId, parentSessionFile, tempRoot, agents, writableAgents, current, getRunId, select, note }) {
	if (process.platform !== "win32") throw new Error("MoA父子审批桥当前仅支持Windows受管命名管道");
	const pipe = `\\\\.\\pipe\\piagent-moa-${randomUUID()}`;
	const token = randomBytes(32).toString("hex");
	const abort = new AbortController();
	const sockets = new Set(); const consumed = new Set();
	let closed = false;
	const stillCurrent = () => !closed && !abort.signal.aborted && current();
	const server = net.createServer((socket) => {
		if (!stillCurrent() || sockets.size >= 8) { socket.destroy(); return; }
		const disconnected = new AbortController();
		sockets.add(socket); socket.setTimeout(65000, () => { disconnected.abort(); socket.destroy(); });
		socket.on("error", () => disconnected.abort()); socket.on("close", () => { disconnected.abort(); sockets.delete(socket); });
		let bytes = Buffer.alloc(0); let received = false;
		socket.on("data", (chunk) => {
			if (received) { socket.destroy(); return; }
			bytes = Buffer.concat([bytes, chunk]);
			if (bytes.length > 32768) { socket.destroy(); return; }
			const newline = bytes.indexOf(10); if (newline < 0) return;
			received = true;
			let request;
			try { if (bytes.subarray(newline + 1).toString("utf8").trim()) throw new Error("extra packet"); request = JSON.parse(bytes.subarray(0, newline).toString("utf8")); if (!request || typeof request !== "object" || Array.isArray(request)) throw new Error("invalid packet"); } catch { socket.destroy(); return; }
			const reply = (allowed) => { if (!socket.destroyed) socket.end(JSON.stringify({ version: 1, nonce: request.nonce, toolCallId: request.toolCallId, allowed }) + "\n"); };
			void (async () => {
				let phase = "请求校验";
				try {
					if (request.version !== 1 || request.parentToolCallId !== undefined || typeof request.token !== "string" || !/^[0-9a-f]{64}$/i.test(request.token) || !timingSafeEqual(Buffer.from(request.token, "hex"), Buffer.from(token, "hex")) || !UUID.test(request.nonce ?? "") || request.parentSessionId !== parentSessionId || typeof request.childSessionId !== "string" || typeof request.childSessionFile !== "string" || typeof request.toolCallId !== "string" || request.toolCallId.length > 256 || typeof request.tool !== "string" || !request.input || typeof request.input !== "object" || Array.isArray(request.input) || !stillCurrent()) { reply(false); return; }
					const runId = getRunId(); if (!runId) { reply(false); return; }
					phase = "运行状态读取";
					const status = await readOwnedMoaStatus({ directory: path.join(tempRoot, "async-subagent-runs", runId), tempRoot, runId, parentSessionId, parentSessionFile });
					if (status.state !== "running") { reply(false); return; }
					const childPath = await realpath(request.childSessionFile);
					let step;
					for (const candidate of status.steps) if (typeof candidate.sessionFile === "string" && agents.has(candidate.agent) && ["running", "pending"].includes(candidate.status)) {
						try { if ((await realpath(candidate.sessionFile)) === childPath) { step = candidate; break; } } catch { /* unready step */ }
					}
					if (!step || ["write", "edit", "bash", "powershell"].includes(request.tool) && !writableAgents.has(step.agent)) { reply(false); return; }
					phase = "原生子会话读取";
					const session = await readOwnedMoaSession({ sessionFile: childPath, parentSessionFile, runId: step.runId ?? runId });
					const actual = session.assistant?.content?.find((part) => part.type === "toolCall" && part.id === request.toolCallId && part.name === request.tool);
					if (session.header?.id !== request.childSessionId || !actual || canonicalJson(actual.arguments) !== canonicalJson(request.input)) { reply(false); return; }
					const unique = `${request.childSessionId}:${request.toolCallId}`;
					if (consumed.has(unique) || consumed.size >= 1024 || !stillCurrent()) { reply(false); return; }
					consumed.add(unique);
					const detail = ["bash", "powershell"].includes(request.tool) ? request.input.command : request.input.path ?? request.input.filePath ?? "";
					const title = "[PI_DECK_SECURITY_CONFIRM]" + JSON.stringify({ tool: request.tool, level: String(request.level ?? "标准"), detail: String(detail), child: step.agent });
					note?.(`子Agent请求审批：${step.agent} · ${request.tool}`);
					phase = "本地确认";
					const answer = await select(title, ["允许执行", "拒绝执行"], { signal: AbortSignal.any([abort.signal, disconnected.signal]), timeout: 60000 });
					const allowed = answer === "允许执行" && stillCurrent() && !socket.destroyed;
					note?.(`子Agent审批${allowed ? "允许" : "拒绝"}：${step.agent} · ${request.tool}`);
					if (allowed) {
						const fresh = await readOwnedMoaStatus({ directory: path.join(tempRoot, "async-subagent-runs", runId), tempRoot, runId, parentSessionId, parentSessionFile });
						if (fresh.state !== "running" || !stillCurrent()) { reply(false); return; }
					}
					reply(allowed);
				} catch (error) { note?.(`子Agent审批桥${phase}失败；本次工具未获批准` + (error instanceof Error && error.message.startsWith("MoA") ? `：${error.message}` : typeof error?.code === "string" ? `（${error.code}）` : "")); reply(false); }
			})();
		});
	});
	await new Promise((resolve, reject) => { server.once("error", reject); server.listen(pipe, () => { server.off("error", reject); resolve(); }); });
	server.on("error", () => {});
	const previous = KEYS.map((key) => process.env[key]);
	// The official workflow's synchronous SDK children share this process; unlike
	// detached spawnRunner children they do not receive its parent-session env slot.
	for (const [index, value] of [pipe, token, parentSessionId, parentSessionId].entries()) process.env[KEYS[index]] = value;
	return { pipe, close() {
		if (closed) return;
		closed = true; abort.abort();
		for (const socket of sockets) socket.destroy();
		server.close();
		if (process.env.PIAGENT_MOA_APPROVAL_TOKEN === token) for (const [index, key] of KEYS.entries()) { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; }
	} };
}
