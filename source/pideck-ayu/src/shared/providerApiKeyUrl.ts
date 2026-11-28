/** User-specified management pages never receive API keys or URL credentials. */
export function normalizeProviderApiKeyUrl(value: unknown): string | undefined {
	if (typeof value !== "string" || !value.trim() || value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) return undefined;
	try {
		const url = new URL(value.trim());
		if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return undefined;
		const sensitive = /^(?:api[-_]?key|key|token|access[-_]?token|refresh[-_]?token|password|secret|authorization|auth)$/i;
		const hashQuery = url.hash.includes("?") ? url.hash.slice(url.hash.indexOf("?") + 1) : url.hash.slice(1);
		for (const params of [url.searchParams, new URLSearchParams(hashQuery)]) {
			for (const [key] of params) if (sensitive.test(key)) return undefined;
		}
		return url.href;
	} catch {
		return undefined;
	}
}
