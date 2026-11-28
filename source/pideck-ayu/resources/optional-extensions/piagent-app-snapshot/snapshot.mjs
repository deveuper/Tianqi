import { execFile } from "node:child_process";

/** Reuse the installed MCP transport; this package contains no capture engine. */
export async function captureSnapshot(pi, definition, region, isCurrent, loadClient = async () => {
	const [{ Client }, { StdioClientTransport }] = await Promise.all([import("@modelcontextprotocol/client"), import("@modelcontextprotocol/client/stdio")]);
	return { Client, StdioClientTransport };
}, options = {}) {
	if (!definition || definition.disabled === true || typeof definition.command !== "string" || !definition.command.trim()) throw new Error("请先安装并启用 Windows Computer Use MCP。");
	if (region !== undefined && (!Array.isArray(region) || region.length !== 4 || !region.every(Number.isFinite) || region[0] >= region[2] || region[1] >= region[3])) throw new Error("快照区域应为 [左, 上, 右, 下] 四个有效坐标。");
	const args = { use_vision: true, use_ui_tree: true, use_annotation: false, ...(region ? { region } : {}) };
	const controller = new AbortController();
	const timeoutMs = options.timeoutMs ?? 60_000;
	const cancel = () => controller.abort(new Error("应用快照已取消。"));
	options.signal?.addEventListener("abort", cancel, { once: true });
	if (options.signal?.aborted) cancel();
	const timeout = setTimeout(() => controller.abort(new Error("应用快照超时，已取消。")), timeoutMs);
	const stale = setInterval(() => { if (!isCurrent()) cancel(); }, 100);
	const wait = (operation) => new Promise((resolve, reject) => {
		const cleanup = () => controller.signal.removeEventListener("abort", aborted);
		const aborted = () => { cleanup(); reject(controller.signal.reason); };
		if (controller.signal.aborted) { Promise.resolve(operation).catch(() => {}); aborted(); return; }
		controller.signal.addEventListener("abort", aborted, { once: true });
		Promise.resolve(operation).then((value) => { cleanup(); resolve(value); }, (error) => { cleanup(); reject(error); });
	});
	let client;
	let transport;
	let closing;
	const close = () => {
		// Authorization cancellation has no transport to close; do not memoize that empty close.
		if (!client && !transport) return Promise.resolve();
		if (closing) return closing;
		const pid = transport?.pid;
		const stopTree = process.platform === "win32" && Number.isInteger(pid) && pid > 0
			? new Promise((resolve) => execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5_000 }, () => resolve()))
			: Promise.resolve();
		closing = new Promise((resolve, reject) => {
			const deadline = setTimeout(() => reject(Object.assign(new Error("应用快照服务清理超时，请重启当前 Agent。"), { code: "SNAPSHOT_CLEANUP_FAILED" })), options.cleanupTimeoutMs ?? 7_000);
			Promise.allSettled([Promise.resolve().then(() => client?.close()), Promise.resolve().then(() => transport?.close()), stopTree]).then(() => { clearTimeout(deadline); resolve(); });
		});
		return closing;
	};
	const abortClose = () => { void close().catch(() => {}); };
	controller.signal.addEventListener("abort", abortClose, { once: true });
	try {
		let handler;
		pi.events.emit("pi-mcp-adapter:tool-approval-request", {
			serverName: "windows-computer-use", originalToolName: "Snapshot", args, origin: "piagent-app-snapshot",
			signal: controller.signal, timeoutMs,
			claim: (next) => { if (handler) return false; handler = next; return true; },
		});
		if (!handler || await wait(handler()) !== "allow_once" || !isCurrent()) throw new Error("应用快照未获本次本地授权。");
		const { Client, StdioClientTransport } = await wait(loadClient());
		if (!isCurrent() || controller.signal.aborted) throw new Error("应用快照已取消。");
		// Snapshot opens its own transport, so the adapter's portable path expansion does not run here.
		const expandHome = (value) => {
			if (typeof value !== "string" || !value.includes("${PIAGENT_HOME}")) return value;
			const home = process.env.PIAGENT_HOME?.trim();
			if (!home) throw new Error("应用快照缺少 PIAGENT_HOME，无法定位便携包资源。");
			return value.replaceAll("${PIAGENT_HOME}", home);
		};
		const transportOptions = { command: expandHome(definition.command), args: (definition.args ?? []).map(expandHome), cwd: expandHome(definition.cwd), env: { ...(definition.inheritEnv === false ? {} : process.env), ...Object.fromEntries(Object.entries(definition.env ?? {}).map(([key, value]) => [key, expandHome(value)])) }, stderr: "pipe" };
		client = new Client({ name: "piagent-app-snapshot", version: "1.0.2" });
		transport = new StdioClientTransport(transportOptions);
		transport.stderr?.on("data", () => {});
		await wait(client.connect(transport, { signal: controller.signal, timeout: timeoutMs }));
		const result = await wait(client.callTool({ name: "Snapshot", arguments: args }, { signal: controller.signal, timeout: timeoutMs }));
		if (!isCurrent() || controller.signal.aborted) throw new Error("应用快照已取消。");
		if (result.isError) throw new Error("Windows-MCP 未能获取界面快照。");
		const content = result.content.filter((item) => item.type === "text" || (item.type === "image" && ["image/png", "image/jpeg", "image/webp"].includes(item.mimeType)));
		if (!content.some((item) => item.type === "text" && item.text.trim())) throw new Error("快照没有控件树或文本内容，不能作为应用快照。");
		if (JSON.stringify(content).length > 20 * 1024 * 1024) throw new Error("快照过大，请指定更小的应用区域。");
		return content;
	} finally {
		clearTimeout(timeout); clearInterval(stale);
		options.signal?.removeEventListener("abort", cancel);
		controller.signal.removeEventListener("abort", abortClose);
		await close();
	}
}

