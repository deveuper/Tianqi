// MCP stdio bridge. stdout contains only protocol frames; the desktop owns all business logic.
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline";

const file = process.argv[2];
if (!file) { process.stderr.write("Pass the desktop MCP connection file shown in Settings.\n"); process.exit(1); }
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const active = new Set();
input.on("line", (line) => {
	const bytes = Buffer.byteLength(line);
	if (bytes > 2 * 1024 * 1024) {
		process.stderr.write("MCP request exceeds the 2 MiB limit.\n");
		// Do not leave the client waiting for a request that was rejected locally.
		// Extremely large frames close the transport instead of parsing another copy.
		if (bytes > 4 * 1024 * 1024) process.exit(1);
		try {
			const request = JSON.parse(line);
			if (typeof request?.id === "string" || typeof request?.id === "number") process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32602, message: "DESKTOP_MCP_REQUEST_TOO_LARGE" } })}\n`);
		} catch { /* An invalid notification has no request id to answer. */ }
		return;
	}
	const work = (async () => {
		let request;
		try {
			request = JSON.parse(line);
			const connection = JSON.parse(await readFile(file, "utf8"));
			const url = new URL(connection.url);
			if (connection.protocol !== 1 || url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.pathname !== "/mcp" || url.username || url.password || !/^[a-f0-9]{64}$/.test(connection.token)) throw new Error("Invalid desktop connection file");
			const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${connection.token}` }, body: line, signal: AbortSignal.timeout(15 * 60 * 1000) });
			if (response.status === 202) return;
			if (!response.ok) throw new Error("Desktop connection rejected");
			const output = await response.text();
			if (Buffer.byteLength(output) > 2 * 1024 * 1024) throw new Error("Desktop response exceeds the size limit");
			process.stdout.write(`${JSON.stringify(JSON.parse(output))}\n`);
		} catch {
			if (request?.id !== undefined) process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, error: { code: -32603, message: "Desktop MCP is unavailable. Enable it in Settings and verify the connection file." } })}\n`);
			else process.stderr.write("Desktop MCP connection failed.\n");
		}
	})();
	active.add(work);
	void work.finally(() => active.delete(work));
});
input.on("close", () => { void Promise.allSettled([...active]); });
