import { createServer, type Server, type IncomingMessage } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { IpcMainInvokeEvent } from "electron";
import type { DesktopMcpStatus } from "../../shared/types/desktopMcp";
import type { DesktopOperationRegistry } from "./DesktopOperationRegistry";

type JsonRpcRequest = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };
const TOOLS = [
	{
		name: "desktop_operations",
		description:
			"List real desktop business operations, parameter order and read/write access. Filter by domain and page. Use sessionsRuntimeList for runtime targets; create sessionsCatalogCreateDraft with args=[{projectId,title,model:{provider,modelId},thinkingLevel}]; send sessionsSendPrompt with args=[{sessionId,requestId,message}]. Model/thinking runtime commands take [{sessionId,agentId,runtimeGeneration}, ...]. MoA runs through sessionsSendPrompt message=/moa ...; fallback is sessionsCatalogUpdate(sessionId,{modelFallback}).",
		inputSchema: { type: "object", properties: { domain: { type: "string", maxLength: 80 }, offset: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1, maximum: 80 } }, additionalProperties: false },
		annotations: { readOnlyHint: true },
	},
	{
		name: "desktop_execute",
		description:
			"Execute a discovered desktop operation through its existing validation/business handler. args follow its parameters in order. Writes require the owner's local opt-in. This does not grant tool approvals, raise permissions, read credentials or use Computer Use. No output is silently truncated; use a paged operation if a result is too large.",
		inputSchema: { type: "object", required: ["operation"], properties: { operation: { type: "string", maxLength: 120 }, args: { type: "array", maxItems: 16, items: {} } }, additionalProperties: false },
	},
];

export class DesktopMcpService {
	private server?: Server;
	private token = "";
	private allowWrites = false;
	private applyQueue: Promise<void> = Promise.resolve();
	private disposed = false;
	constructor(private readonly deps: { registry: DesktopOperationRegistry; event: () => IpcMainInvokeEvent; connectionFile: string; helperPath: string; version: string }) {}

	getStatus(): DesktopMcpStatus {
		return { running: Boolean(this.server), allowWrites: this.allowWrites, operationCount: this.deps.registry.list().length, ...(this.server ? { connectionFile: this.deps.connectionFile, helperPath: this.deps.helperPath } : {}) };
	}

	applySettings(settings: { desktopMcpEnabled?: boolean; desktopMcpAllowWrites?: boolean }): Promise<void> {
		const next = this.applyQueue
			.catch(() => undefined)
			.then(async () => {
				if (this.disposed) throw new Error("DESKTOP_MCP_STOPPED");
				if (settings.desktopMcpEnabled !== true) {
					await this.stopCurrent();
					return;
				}
				this.allowWrites = settings.desktopMcpAllowWrites === true;
				if (!this.server) await this.start();
			});
		this.applyQueue = next;
		return next;
	}

	private async start(): Promise<void> {
		this.token = randomBytes(32).toString("hex");
		const server = createServer(async (request, response) => {
			response.setHeader("Content-Type", "application/json");
			response.setHeader("Cache-Control", "no-store");
			const bearer = request.headers.authorization;
			const expected = Buffer.from(`Bearer ${this.token}`);
			const provided = Buffer.from(typeof bearer === "string" ? bearer : "");
			if (request.headers.origin || !["127.0.0.1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "") || provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
				response.writeHead(401).end(JSON.stringify({ error: "Unauthorized" }));
				return;
			}
			if (request.url !== "/mcp" || request.method !== "POST") {
				response.writeHead(405).end();
				return;
			}
			let id: string | number | null = null;
			try {
				const message = await this.readRequest(request);
				id = message.id ?? null;
				const result = await this.dispatch(message);
				if (message.id === undefined) {
					response.writeHead(202).end();
					return;
				}
				const body = JSON.stringify({ jsonrpc: "2.0", id, result });
				if (Buffer.byteLength(body) > 2 * 1024 * 1024) throw new Error("DESKTOP_MCP_RESULT_TOO_LARGE_USE_PAGED_OPERATION");
				response.writeHead(200).end(body);
			} catch (error) {
				const message = error && typeof error === "object" && "message" in error ? String(error.message) : "DESKTOP_MCP_FAILED";
				// Only our stable boundary codes leave the process; underlying errors can contain tokens.
				const safe = /^DESKTOP_MCP_[A-Z_]+$/.test(message) ? message : "DESKTOP_MCP_OPERATION_FAILED";
				response.writeHead(200).end(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message: safe } }));
			}
		});
		server.requestTimeout = 30_000;
		server.headersTimeout = 10_000;
		await new Promise<void>((done, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				server.off("error", reject);
				done();
			});
		});
		this.server = server;
		try {
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("DESKTOP_MCP_START_FAILED");
			await mkdir(dirname(this.deps.connectionFile), { recursive: true });
			await writeFile(this.deps.connectionFile, JSON.stringify({ protocol: 1, url: `http://127.0.0.1:${address.port}/mcp`, token: this.token, pid: process.pid }), { mode: 0o600 });
		} catch (error) {
			await this.stopCurrent();
			throw error;
		}
	}

	private async readRequest(request: IncomingMessage): Promise<JsonRpcRequest> {
		const chunks: Buffer[] = [];
		let size = 0;
		for await (const chunk of request) {
			const data = Buffer.from(chunk);
			size += data.length;
			if (size > 2 * 1024 * 1024) throw new Error("DESKTOP_MCP_REQUEST_TOO_LARGE");
			chunks.push(data);
		}
		let raw: unknown;
		try {
			raw = JSON.parse(Buffer.concat(chunks).toString("utf8"));
		} catch {
			throw new Error("DESKTOP_MCP_INVALID_JSON");
		}
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("DESKTOP_MCP_INVALID_REQUEST");
		const message = raw as Partial<JsonRpcRequest>;
		if (
			message.jsonrpc !== "2.0" ||
			typeof message.method !== "string" ||
			message.method.length > 100 ||
			(message.id !== undefined && typeof message.id !== "string" && typeof message.id !== "number") ||
			(message.params !== undefined && (!message.params || typeof message.params !== "object" || Array.isArray(message.params)))
		)
			throw new Error("DESKTOP_MCP_INVALID_REQUEST");
		return message as JsonRpcRequest;
	}

	private async dispatch(message: JsonRpcRequest): Promise<unknown> {
		if (message.method === "initialize") return { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "pi-deveagent-desktop", version: this.deps.version } };
		if (message.method === "notifications/initialized" || message.method === "notifications/cancelled" || message.method === "ping") return {};
		if (message.method === "tools/list") return { tools: TOOLS };
		if (message.method !== "tools/call") throw new Error("DESKTOP_MCP_METHOD_UNAVAILABLE");
		const params = message.params ?? {};
		const args = params.arguments ?? {};
		if (!args || typeof args !== "object" || Array.isArray(args)) throw new Error("DESKTOP_MCP_INVALID_ARGUMENTS");
		const input = args as Record<string, unknown>;
		let result: unknown;
		if (params.name === "desktop_operations") {
			if (Object.keys(input).some((key) => !["domain", "offset", "limit"].includes(key)) || (input.domain !== undefined && (typeof input.domain !== "string" || input.domain.length > 80))) throw new Error("DESKTOP_MCP_INVALID_ARGUMENTS");
			const offset = input.offset ?? 0;
			const limit = input.limit ?? 40;
			if (!Number.isSafeInteger(offset) || Number(offset) < 0 || !Number.isSafeInteger(limit) || Number(limit) < 1 || Number(limit) > 80) throw new Error("DESKTOP_MCP_INVALID_PAGE");
			const operations = this.deps.registry.list(input.domain as string | undefined);
			result = { total: operations.length, offset, operations: operations.slice(Number(offset), Number(offset) + Number(limit)), nextOffset: Number(offset) + Number(limit) < operations.length ? Number(offset) + Number(limit) : null, allowWrites: this.allowWrites };
		} else if (params.name === "desktop_execute") {
			if (Object.keys(input).some((key) => !["operation", "args"].includes(key)) || typeof input.operation !== "string" || input.operation.length > 120 || (input.args !== undefined && !Array.isArray(input.args))) throw new Error("DESKTOP_MCP_INVALID_ARGUMENTS");
			try {
				result = await this.deps.registry.invoke(input.operation, (input.args ?? []) as unknown[], this.deps.event(), this.allowWrites);
			} catch (error) {
				const message = error && typeof error === "object" && "message" in error ? String(error.message) : "";
				const code = /^DESKTOP_MCP_[A-Z_]+$/.test(message) ? message : "DESKTOP_MCP_OPERATION_FAILED";
				return { content: [{ type: "text", text: code }], isError: true };
			}
		} else throw new Error("DESKTOP_MCP_TOOL_UNAVAILABLE");
		return { content: [{ type: "text", text: JSON.stringify(result ?? null) }] };
	}

	async stop(): Promise<void> {
		this.disposed = true;
		await this.applyQueue.catch(() => undefined);
		await this.stopCurrent();
	}

	private async stopCurrent(): Promise<void> {
		const server = this.server;
		this.server = undefined;
		this.allowWrites = false;
		if (server)
			await new Promise<void>((done) => {
				server.close(() => done());
				server.closeAllConnections();
			});
		try {
			const file = JSON.parse(await readFile(this.deps.connectionFile, "utf8"));
			if (file.token === this.token && file.pid === process.pid) await unlink(this.deps.connectionFile);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		this.token = "";
	}
}
