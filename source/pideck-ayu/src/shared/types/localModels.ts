/** Optional desktop runtime domain; never persisted in Pi provider/auth settings. */
export type LocalModelEngine = "llamacpp" | "ollama" | "lmstudio" | "openai";
export interface LocalModelParameters {
	contextSize?: number;
	gpuLayers?: number;
	threads?: number;
	batchSize?: number;
	parallel?: number;
	temperature?: number;
	topP?: number;
	topK?: number;
	minP?: number;
	repeatPenalty?: number;
	seed?: number;
	flashAttention?: "on" | "off" | "auto";
	cacheTypeK?: "f16" | "q8_0" | "q4_0";
	cacheTypeV?: "f16" | "q8_0" | "q4_0";
	reasoningBudget?: number;
	specType?: "none" | "ngram-simple" | "draft" | "mtp";
	draftModelPath?: string;
}
export interface LocalModelProfile {
	id: string;
	name: string;
	engine: LocalModelEngine;
	executablePath?: string;
	modelPath?: string;
	mmprojPath?: string;
	modelId?: string;
	/** Absent means the existing single-GGUF launch mode. */
	llamaMode?: "single" | "router";
	modelsDirectory?: string;
	modelsPresetPath?: string;
	maxLoadedModels?: number;
	lmstudioMode?: "external" | "headless";
	port: number;
	/** Only HTTP loopback endpoints are accepted. */
	baseUrl?: string;
	parameters: LocalModelParameters;
}
export interface LocalModelConfig {
	version: 1;
	enabled: boolean;
	profiles: LocalModelProfile[];
	managedRuntime?: { current: string; previous?: string };
}
export interface LocalRuntimeStatus {
	profileId: string;
	state: "stopped" | "starting" | "running" | "error";
	owned: boolean;
	pid?: number;
	endpoint: string;
	error?: string;
	log: string;
}
export interface LocalModelsState {
	config: LocalModelConfig;
	runtimes: LocalRuntimeStatus[];
}
export interface LocalRuntimeInstallation {
	engine: LocalModelEngine;
	executablePath: string;
	source: "path" | "common" | "managed" | "manual";
}
export interface LocalRuntimeCapabilities {
	executablePath: string;
	flags: string[];
	help: string;
	specTypes?: string[];
	error?: string;
}
export interface LocalRuntimeModel {
	id: string;
	name: string;
	loaded?: boolean;
	size?: number;
	vision?: boolean;
}
export interface LocalRuntimeInspection {
	reachable: boolean;
	models: LocalRuntimeModel[];
	error?: string;
}
export interface LocalBatImport {
	profile: LocalModelProfile;
	warnings: string[];
}
export interface LocalRuntimeRelease {
	tag: string;
	name: string;
	assets: { name: string; url: string; size: number; sha256?: string; variant: "cpu" | "cuda" }[];
}
export interface LocalModelsApi {
	getState(): Promise<LocalModelsState>;
	setEnabled(enabled: boolean): Promise<LocalModelsState>;
	saveProfile(profile: LocalModelProfile): Promise<LocalModelsState>;
	removeProfile(id: string): Promise<LocalModelsState>;
	discover(manualPath?: string): Promise<LocalRuntimeInstallation[]>;
	probe(executablePath: string, requestId?: string): Promise<LocalRuntimeCapabilities>;
	start(id: string): Promise<LocalRuntimeStatus>;
	stop(id: string): Promise<LocalRuntimeStatus>;
	cancel(id: string): Promise<void>;
	inspect(id: string): Promise<LocalRuntimeInspection>;
	modelAction(id: string, model: string, action: "load" | "unload"): Promise<LocalRuntimeInspection>;
	importBat(text: string, baseDir: string): Promise<LocalBatImport>;
	chooseFile(kind: "executable" | "model" | "mmproj" | "bat"): Promise<string | null>;
	readBat(path: string): Promise<LocalBatImport>;
	getReleases(): Promise<LocalRuntimeRelease[]>;
	installRuntime(tag: string, assetName: string): Promise<LocalModelsState>;
	rollbackRuntime(): Promise<LocalModelsState>;
}
