// 二维码令牌只在本标签页生效。禁用存储时仍可在当前页面使用。
export const WEB_TOKEN_STORAGE_KEY = "pideck-web-token";
const browser = typeof window !== "undefined" && /^https?:$/.test(window.location?.protocol) ? window : undefined;
let webToken: string | null = null;
let unauthorized = false;
const listeners = new Set<(required: boolean) => void>();

function updateToken(token: string | null) {
	webToken = token;
	try {
		if (token) browser?.sessionStorage.setItem(WEB_TOKEN_STORAGE_KEY, token);
		else browser?.sessionStorage.removeItem(WEB_TOKEN_STORAGE_KEY);
	} catch {
		// 隐私浏览、受限 WebView 或存储已满，保留内存中的令牌。
	}
}

function captureToken() {
	if (!browser) return false;
	const url = new URL(browser.location.href);
	const fragment = new URLSearchParams(url.hash.slice(1));
	const token = fragment.get("token") ?? url.searchParams.get("token");
	if (token === null) return false;
	url.searchParams.delete("token");
	if (fragment.has("token")) {
		fragment.delete("token");
		url.hash = fragment.toString();
	}
	try {
		browser.history.replaceState(browser.history.state, "", url.href);
	} catch {
		// 部分嵌入式浏览器禁止修改历史记录。
	}
	updateToken(token && /^[!-~]+$/.test(token) ? token : null);
	return true;
}

if (browser && !captureToken()) {
	try {
		webToken = browser.sessionStorage.getItem(WEB_TOKEN_STORAGE_KEY);
	} catch {
		// 无可恢复的标签页凭据。
	}
}

function setUnauthorized(required: boolean) {
	if (required === unauthorized) return;
	unauthorized = required;
	for (const listener of listeners) listener(required);
}

export function watchWebAuth(listener: (required: boolean) => void) {
	const reconnect = () => {
		if (captureToken()) setUnauthorized(false);
	};
	listeners.add(listener);
	listener(unauthorized);
	browser?.addEventListener("hashchange", reconnect);
	return () => {
		listeners.delete(listener);
		browser?.removeEventListener("hashchange", reconnect);
	};
}

export function getWebAuthHeaders(): Record<string, string> {
	return webToken ? { authorization: `Bearer ${webToken}` } : {};
}

/** REST 和流式聊天共用。迟到的旧请求不能注销刚扫码获得的新令牌。 */
export async function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const token = webToken;
	const headers = new Headers(init?.headers);
	if (token) headers.set("authorization", `Bearer ${token}`);
	const response = await fetch(input, { ...init, headers });
	if (response.status === 401 && token === webToken) {
		updateToken(null);
		setUnauthorized(true);
	}
	return response;
}
