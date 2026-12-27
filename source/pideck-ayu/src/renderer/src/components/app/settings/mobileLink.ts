import type { AppSettings, WebNetworkAddress, WebServiceStatusInfo } from "../../../../../shared/types";

type WebSettings = Pick<AppSettings, "webServiceEnabled" | "webServiceHost" | "webServicePort">;

export const loopbackHost = "127.0.0.1";
export const isLocalWebHost = (host: string) => host === loopbackHost || host === "::1" || host === "localhost";

export function isPrivateWebAddress(item: WebNetworkAddress): boolean {
	if (!item.isPrivate) return false;
	const octets = item.address.split(".").map(Number);
	if (octets.length !== 4 || octets.join(".") !== item.address || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
	const [a, b] = octets;
	return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

/** 监听地址、保存值和未提交的端口输入必须一致。只向二维码和打开操作提供带令牌的链接。 */
export function webServiceLinks(saved: WebSettings, draft: WebSettings, portInput: string, status: WebServiceStatusInfo | null, addresses: WebNetworkAddress[]) {
	const local = isLocalWebHost(saved.webServiceHost);
	const validHost = local || addresses.some((item) => item.address === saved.webServiceHost && isPrivateWebAddress(item));
	const validPort = Number.isInteger(saved.webServicePort) && saved.webServicePort >= 1 && saved.webServicePort <= 65535;
	const configured = validHost && validPort && saved.webServiceEnabled;
	const canRestart = configured && draft.webServiceEnabled && draft.webServiceHost === saved.webServiceHost && draft.webServicePort === saved.webServicePort && portInput === String(saved.webServicePort);
	const inactive = { origin: "", openUrl: "", qrUrl: "", canRestart };
	if (!configured || !status?.running || status.host !== saved.webServiceHost || status.port !== saved.webServicePort) return inactive;
	const origin = `http://${status.host === "::1" ? "[::1]" : status.host}:${status.port}`;
	if (!canRestart) return { ...inactive, origin };
	// Use a new entry URL to avoid immutable responses cached by older mobile clients.
	const entry = origin + "/?web=2";
	if (local) return { ...inactive, origin, openUrl: status.requiresAuth ? "" : entry };
	if (!status.requiresAuth || !status.token?.trim()) return { ...inactive, origin };
	const url = `${entry}#token=${encodeURIComponent(status.token)}`;
	return { origin, openUrl: url, qrUrl: url, canRestart };
}
