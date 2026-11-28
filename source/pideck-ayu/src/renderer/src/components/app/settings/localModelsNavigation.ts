import type { SettingsFocusTarget } from "../../../atoms/app-ui-atoms";
import type { LocalModelEngine, LocalModelProfile } from "../../../../../shared/types/localModels";

export const LOCAL_PROVIDER_PRESET_IDS: Partial<Record<LocalModelEngine, string>> = {
	llamacpp: "llama-cpp",
	ollama: "ollama",
	lmstudio: "lm-studio",
};

/** Build the explicit additive route into Pi's existing Add Provider form. */
export function localProviderSettingsFocus(profile: Pick<LocalModelProfile, "engine" | "baseUrl" | "port">): SettingsFocusTarget | null {
	const id = LOCAL_PROVIDER_PRESET_IDS[profile.engine];
	if (!id) return null;
	return {
		tab: "common",
		pane: "config",
		configTab: "models",
		backendPane: "pi",
		localProviderPreset: {
			id,
			baseUrl: profile.baseUrl ?? `http://127.0.0.1:${profile.port}/v1`,
		},
	};
}
