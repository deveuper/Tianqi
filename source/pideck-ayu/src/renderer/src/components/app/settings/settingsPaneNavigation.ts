import type { SettingsFocusTarget, SettingsPaneId } from "../../../atoms/app-ui-atoms";

/** Legacy resource deep links keep their destination when capabilities move to a top-level pane. */
export function settingsPaneForTarget(target: SettingsFocusTarget | null | undefined, fallback: SettingsPaneId): SettingsPaneId {
	if (!target?.pane) return target ? "settings" : fallback;
	return target.pane === "capabilities" || target.configSection ? "capabilities" : "config";
}

export function isConfigurationPane(pane: SettingsPaneId): boolean {
	return pane === "config" || pane === "capabilities";
}
