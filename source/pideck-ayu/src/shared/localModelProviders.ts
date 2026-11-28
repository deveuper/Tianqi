/** Official OpenAI-compatible local endpoints. Selecting a preset never starts a server or downloads a model. */
export const LOCAL_MODEL_PRESETS = [
	{ id: "ollama", name: "Ollama", baseUrl: "http://127.0.0.1:11434/v1", api: "openai-completions", docs: "https://docs.ollama.com/api/openai-compatibility" },
	{ id: "lm-studio", name: "LM Studio", baseUrl: "http://127.0.0.1:1234/v1", api: "openai-completions", docs: "https://lmstudio.ai/docs/developer/openai-compat" },
	{ id: "llama-cpp", name: "llama.cpp", baseUrl: "http://127.0.0.1:8080/v1", api: "openai-completions", docs: "https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md" },
] as const;

/** Pi requires a configured key to expose custom models. This public marker is not a credential. */
export const LOCAL_NO_AUTH_KEY = "piagent-local-no-auth";

export function isLocalModelEndpoint(value: unknown): boolean {
	if (typeof value !== "string" || /[\\\s]/.test(value)) return false;
	// Validate the original authority too: URL normalizes 127.1/integer/hex hosts to loopback.
	if (!/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::[0-9]+)?(?:\/|$)/i.test(value)) return false;
	try {
		const url = new URL(value);
		return url.protocol === "http:" && !url.username && !url.password && !url.search && !url.hash && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	} catch {
		return false;
	}
}

function localCompatibleApi(api: unknown): boolean {
	return api === undefined || api === "" || api === "openai-completions" || api === "openai-chat-completions";
}

export function displayModelApiKey(value: unknown): string {
	return typeof value === "string" && value.trim() !== LOCAL_NO_AUTH_KEY ? value : "";
}

export function canConnectModelProvider(baseUrl: unknown, apiKey: unknown, api?: unknown): boolean {
	return typeof baseUrl === "string" && baseUrl.trim().length > 0 && (displayModelApiKey(apiKey).trim().length > 0 || (isLocalModelEndpoint(baseUrl) && localCompatibleApi(api)));
}

export function piCompatibleApiKey(baseUrl: unknown, apiKey: unknown, api?: unknown): string | undefined {
	const actual = displayModelApiKey(apiKey);
	if (actual.trim()) return actual;
	return isLocalModelEndpoint(baseUrl) && localCompatibleApi(api) ? LOCAL_NO_AUTH_KEY : undefined;
}
