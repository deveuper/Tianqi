import type { AvailableModel } from "./agent";

export type MoaThinkingLevel = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
export type MoaRolePreference = { name: string; model: string; prompt?: string; thinking?: MoaThinkingLevel };
export type MoaPreferences = {
	proposals: MoaRolePreference[];
	reviewer: MoaRolePreference;
	final: MoaRolePreference;
	executor?: MoaRolePreference;
	rounds?: number;
	forceRounds?: boolean;
	timeoutMinutes?: number;
	tokenBudget?: number;
};
export type MoaTemplate = { id: string; name: string; description?: string; recommendation?: string; preferences: MoaPreferences };
export type MoaScope = { projectPath?: string; sessionId?: string };
export type MoaPreferenceLibrary = {
	schemaVersion: 2;
	defaultTemplateId: string;
	templates: MoaTemplate[];
	projectOverrides: Record<string, MoaPreferences>;
	sessionOverrides: Record<string, MoaPreferences>;
};
export type MoaSaveRequest = { preferences?: MoaPreferences; scope?: MoaScope; templateId?: string; templateName?: string; setDefault?: boolean; clearOverride?: boolean };
export type MoaPreferencesReadResult = {
	configPath: string;
	configured: boolean;
	preferences: MoaPreferences;
	error?: string;
	templates?: MoaTemplate[];
	defaultTemplateId?: string;
	source?: "global" | "project" | "session";
};
export type MoaConfigSnapshot = MoaPreferencesReadResult & { models: AvailableModel[] };
