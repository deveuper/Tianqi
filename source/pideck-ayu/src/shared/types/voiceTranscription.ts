export type VoiceTranscriptionPublicConfig = {
	backend?: "remote" | "local";
	localEnabled?: boolean;
	localModel?: "int8" | "fp32" | "custom";
	localModelPath?: string;
	localTokensPath?: string;
	localReady?: boolean;
	baseUrl: string;
	model: string;
	language: string;
	hasApiKey: boolean;
};

export type VoiceTranscriptionSaveInput = {
	backend?: "remote" | "local";
	localEnabled?: boolean;
	localModel?: "int8" | "fp32" | "custom";
	localModelPath?: string;
	localTokensPath?: string;
	baseUrl: string;
	model: string;
	language: string;
	apiKey?: string;
	clearApiKey?: boolean;
};

export type VoiceTranscriptionConfigErrorCode = "invalidConfig" | "secureStorageUnavailable" | "saveFailed";

export type VoiceTranscriptionSaveResult = { ok: true; config: VoiceTranscriptionPublicConfig } | { ok: false; error: VoiceTranscriptionConfigErrorCode };

export type VoiceTranscriptionRequest = {
	requestId: string;
	audio: ArrayBuffer;
	mimeType: string;
};

export type VoiceTranscriptionErrorCode = "invalidRequest" | "notConfigured" | "invalidKey" | "badBaseUrl" | "network" | "timeout" | "cancelled" | "http" | "empty" | "localUnavailable" | "localFailed";

export type VoiceTranscriptionResult = { ok: true; text: string } | { ok: false; error: VoiceTranscriptionErrorCode };

export type LocalVoicePluginAction = "install" | "prepare" | "update" | "uninstall" | "cancel";

export type LocalVoicePluginStatus = {
	installed: boolean;
	ready: boolean;
	version?: string;
	busy: boolean;
	downloadedBytes: number;
	totalBytes: number;
	error?: "pluginMissing" | "modelMissing" | "integrity" | "network" | "cancelled" | "installFailed";
	modelDirectory: string;
};
