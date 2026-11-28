export const DEFAULT_VOICE_TRANSCRIPTION_CONFIG = {
	baseUrl: "https://api.openai.com/v1",
	model: "whisper-1",
	language: "",
} as const;

export const VOICE_TRANSCRIPTION_MAX_AUDIO_BYTES = 25 * 1024 * 1024;
export const VOICE_TRANSCRIPTION_TIMEOUT_MS = 60_000;

const MAX_BASE_URL_LENGTH = 2048;
const MAX_MODEL_LENGTH = 200;
const MAX_LANGUAGE_LENGTH = 35;
const MAX_API_KEY_LENGTH = 4096;

export type SanitizedVoiceTranscriptionConfig = {
	backend?: "remote" | "local";
	localEnabled?: boolean;
	localModel?: "int8" | "fp32" | "custom";
	localModelPath?: string;
	localTokensPath?: string;
	baseUrl: string;
	model: string;
	language: string;
};

/** Validate the renderer-owned, non-secret part of the transcription config. */
export function sanitizeVoiceTranscriptionConfig(input: unknown): SanitizedVoiceTranscriptionConfig | null {
	if (!isRecord(input)) return null;
	const rawBaseUrl = Reflect.get(input, "baseUrl");
	const rawModel = Reflect.get(input, "model");
	const rawLanguage = Reflect.get(input, "language");
	const baseUrl = typeof rawBaseUrl === "string" ? rawBaseUrl.trim() : "";
	const model = typeof rawModel === "string" ? rawModel.trim() : "";
	const language = typeof rawLanguage === "string" ? rawLanguage.trim() : "";
	if (!baseUrl || baseUrl.length > MAX_BASE_URL_LENGTH || !model || model.length > MAX_MODEL_LENGTH || language.length > MAX_LANGUAGE_LENGTH || !normalizeVoiceTranscriptionUrl(baseUrl)) {
		return null;
	}
	const backend = input.backend;
	if (backend !== undefined && backend !== "remote" && backend !== "local") return null;
	const localModel = input.localModel;
	if (localModel !== undefined && localModel !== "int8" && localModel !== "fp32" && localModel !== "custom") return null;
	if (input.localEnabled !== undefined && typeof input.localEnabled !== "boolean") return null;
	const localPaths: { localModelPath?: string; localTokensPath?: string } = {};
	for (const field of ["localModelPath", "localTokensPath"] as const) {
		const value = input[field];
		if (value !== undefined && (typeof value !== "string" || value.length > 4096 || value.includes("\0"))) return null;
		if (typeof value === "string") localPaths[field] = value.trim();
	}
	if (backend === "local" && language && !["auto", "zh", "en", "yue", "ja", "ko"].includes(language)) return null;
	return { baseUrl, model, language, ...(backend ? { backend } : {}), ...(localModel ? { localModel } : {}), ...(typeof input.localEnabled === "boolean" ? { localEnabled: input.localEnabled } : {}), ...localPaths };
}

function isRecord(input: unknown): input is Record<string, unknown> {
	return Boolean(input) && typeof input === "object";
}

export function sanitizeVoiceTranscriptionApiKey(input: unknown): string | null {
	if (typeof input !== "string") return null;
	const apiKey = input.trim();
	return apiKey && apiKey.length <= MAX_API_KEY_LENGTH ? apiKey : null;
}

/** Accept either an API base URL or the complete OpenAI-compatible endpoint. */
export function normalizeVoiceTranscriptionUrl(input: string): string | null {
	if (!input || input.length > MAX_BASE_URL_LENGTH) return null;
	try {
		const url = new URL(input.trim());
		if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
			return null;
		}
		if (url.search || url.hash) return null;
		const path = url.pathname.replace(/\/+$/, "");
		if (path.endsWith("/audio/transcriptions")) {
			url.pathname = path;
		} else if (!path) {
			url.pathname = "/v1/audio/transcriptions";
		} else {
			url.pathname = `${path}/audio/transcriptions`;
		}
		return url.toString();
	} catch {
		return null;
	}
}
