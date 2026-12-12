import { session } from "electron";
import type { QuitCleanupRegistry } from "../lifecycle/QuitCleanupRegistry";
import { isManagedDistribution } from "../localProfile";

/** 受管版只比较内置扩展和技能。把域名解析交给 Chromium，避免退出时等待 Node 原生解析任务。 */
export function createResourceComparisonFetch(cleanup: QuitCleanupRegistry): typeof fetch | undefined {
	if (!isManagedDistribution()) return undefined;
	const shutdown = new AbortController();
	cleanup.register("resource-comparisons", () => shutdown.abort());

	return async (url, init) => {
		const signal = init?.signal ? AbortSignal.any([shutdown.signal, init.signal]) : shutdown.signal;
		// 主源被取消后，更新器仍会尝试备用源。退出期间不再启动新请求。
		signal.throwIfAborted();
		if (typeof url !== "string") throw new TypeError("Expected a manifest URL");
		const userAgent = new Headers(init?.headers).get("user-agent");
		// 独立内存分区沿用系统代理，不借用工作台会话的 Cookie、认证或缓存。
		return session.fromPartition("tianqi-resource-comparisons", { cache: false }).fetch(url, {
			headers: userAgent ? { "user-agent": userAgent } : undefined,
			credentials: "omit",
			cache: "no-store",
			bypassCustomProtocolHandlers: true,
			redirect: init?.redirect,
			signal,
		});
	};
}
