import { captureSnapshot } from "./snapshot.mjs";

export const SNAPSHOT_WIDGET = "piagent-app-snapshot-status";

/** Slash capture starts a bounded background job; it never owns the agent turn. */
export default function appSnapshot(pi, services = {}) {
	let generation = 0;
	let active;
	const publish = (job, phase, message) => {
		if (job.owner === generation) {
			try { job.ctx.ui.setWidget(SNAPSHOT_WIDGET, [JSON.stringify({ id: job.id, phase, message })]); } catch { /* A closed UI cannot keep the owned capture process alive. */ }
		}
	};
	const notify = (job, message, type) => { if (job.owner === generation) { try { job.ctx.ui.notify(message, type); } catch { /* The runtime may be shutting down. */ } } };
	const cancel = async () => {
		const job = active;
		if (!job) return;
		publish(job, "cancelling", "正在取消应用快照…");
		job.controller.abort(new Error("应用快照已取消。"));
		await job.done;
	};
	pi.on("session_start", async () => { generation += 1; await cancel(); });
	pi.on("session_shutdown", async () => { generation += 1; await cancel(); });
	pi.registerCommand("app-snapshot", {
		description: "应用快照：读取界面控件树和图片；cancel 取消，不启动模型生成",
		handler: async (args, ctx) => {
			if (args.trim() === "cancel") { await cancel(); return; }
			if (active) { ctx.ui.notify("应用快照正在进行，可点击取消快照。", "warning"); return; }
			const job = { id: crypto.randomUUID(), owner: generation, ctx, controller: new AbortController(), done: undefined };
			active = job;
			publish(job, "capturing", "等待本地确认或获取应用快照…");
			const timeout = setTimeout(() => job.controller.abort(new Error("应用快照超时，已取消。")), services.timeoutMs ?? 60_000);
			// Give RPC preflight its response immediately; work/consent is separately cancellable.
			job.done = Promise.resolve().then(async () => {
				let phase = "done";
				let message = "应用快照已添加；下一条消息才交给模型。";
				try {
					if (job.controller.signal.aborted) throw job.controller.signal.reason;
					if (!pi.getAllTools().some((tool) => tool.name === "mcp")) throw new Error("请先启用 pi-mcp-adapter 扩展。");
					const region = args.trim() ? JSON.parse(args.trim()) : undefined;
					const pendingConfig = services.loadConfig ? services.loadConfig(ctx.cwd) : import("pi-mcp-adapter/config").then(({ loadMcpConfig }) => loadMcpConfig(undefined, ctx.cwd));
					const config = await new Promise((resolve, reject) => {
						const abort = () => reject(job.controller.signal.reason);
						job.controller.signal.addEventListener("abort", abort, { once: true });
						Promise.resolve(pendingConfig).then((value) => { job.controller.signal.removeEventListener("abort", abort); resolve(value); }, (error) => { job.controller.signal.removeEventListener("abort", abort); reject(error); });
					});
					const content = await (services.capture ?? captureSnapshot)(pi, config.mcpServers?.["windows-computer-use"], region, () => job.owner === generation && active === job, undefined, { signal: job.controller.signal, timeoutMs: services.timeoutMs ?? 60_000 });
					if (job.owner !== generation || job.controller.signal.aborted) throw job.controller.signal.reason ?? new Error("应用快照已取消。");
					pi.sendMessage({ customType: "piagent-app-snapshot", content, display: true, details: { source: "Windows-MCP Snapshot", includesUiTree: true } }, { triggerTurn: false });
				} catch (error) {
					const cleanupFailed = error?.code === "SNAPSHOT_CLEANUP_FAILED";
					phase = job.controller.signal.aborted && !cleanupFailed ? "cancelled" : "failed";
					message = job.controller.signal.aborted && !cleanupFailed ? job.controller.signal.reason?.message ?? "应用快照已取消。" : error instanceof Error ? error.message : "应用快照失败";
					notify(job, message, phase === "cancelled" ? "info" : "error");
				} finally {
					clearTimeout(timeout);
					if (active === job) active = undefined;
					publish(job, phase, message);
					if (job.owner === generation && !active) {
						try { ctx.ui.setWidget(SNAPSHOT_WIDGET, undefined); } catch { /* A stopped runtime has no live widgets. */ }
					}
				}
			});
		},
	});
}

