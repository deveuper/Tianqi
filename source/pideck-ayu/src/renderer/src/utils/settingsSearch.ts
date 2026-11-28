import type { SettingsFocusTarget } from "../atoms/app-ui-atoms";
import type { TranslationKey } from "../i18n";
import { SETTINGS_TAB_IDS, SETTINGS_TAB_KEYWORDS, SETTINGS_TAB_LABEL_KEYS } from "../components/app/settings/settingsTabLayout";
import { SETTINGS_FIELD_ANCHORS } from "./settingsFieldAnchors";

export type SettingsSearchEntry = { id: string; label: string; keywords: readonly string[]; target: SettingsFocusTarget };

export function settingsSearchEntries(translate: (key: TranslationKey) => string, managedPiAgent = true, localModelsEnabled = true): SettingsSearchEntry[] {
	const entries: SettingsSearchEntry[] = [
		{ id: "voice", label: translate("settings.search.voice"), keywords: ["语音", "本地", "录音", "voice", "speech", "SenseVoice", "离线"], target: { tab: "common", section: "voice-input" } },
		{ id: "models", label: translate("settings.search.models"), keywords: ["模型", "供应商", "API", "token", "model", "provider"], target: { tab: "common", pane: "config", configTab: "models", backendPane: "pi" } },
		{ id: "extensions", label: translate("settings.search.extensions"), keywords: ["插件", "扩展", "plugin", "extension", "install"], target: { tab: "common", pane: "config", configSection: "extensions", backendPane: "pi" } },
		{ id: "mcp", label: "MCP", keywords: ["MCP", "工具", "服务", "server"], target: { tab: "common", pane: "config", configTab: "mcp", backendPane: "pi" } },
		{ id: "catalog", label: translate("config.extensionStorePiOfficial"), keywords: ["商店", "marketplace", "store", "catalog", "skill", "技能", "主题", "Agent 能力"], target: { tab: "common", pane: "capabilities", configSection: "store", backendPane: "pi" } },
		...SETTINGS_TAB_IDS.map((tab) => ({ id: `tab-${tab}`, label: translate(SETTINGS_TAB_LABEL_KEYS[tab]), keywords: SETTINGS_TAB_KEYWORDS[tab], target: { tab } })),
		...SETTINGS_FIELD_ANCHORS.filter((anchor) => anchor.slug !== "voice-input").map((anchor) => ({ id: `field-${anchor.slug}`, label: translate(anchor.labelKey), keywords: anchor.keywords, target: { tab: anchor.tab, section: anchor.slug } })),
	];
	const visibleEntries = localModelsEnabled ? entries : entries.filter((entry) => entry.target.tab !== "localModels");
	if (!managedPiAgent) return visibleEntries;
	return visibleEntries
		.filter((entry) => entry.target.section !== "dsh-runner-node")
		.map((entry) => ({ ...entry, keywords: entry.keywords.filter((keyword) => !/\bdsh\b/i.test(keyword)) }));
}

const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase().trim();

/** Every search word must match; preserve catalog order for equal scores. */
export function searchSettings(entries: readonly SettingsSearchEntry[], query: string, limit = 10): SettingsSearchEntry[] {
	const words = normalize(query).split(/\s+/).filter(Boolean);
	const max = Math.max(0, Math.floor(limit));
	if (words.length === 0) return entries.slice(0, max);
	return entries
		.map((entry, index) => {
			const label = normalize(entry.label);
			const haystack = normalize([entry.label, ...entry.keywords].join(" "));
			return { entry, index, matches: words.every((word) => haystack.includes(word)), score: words.reduce((score, word) => score + (label === word ? 4 : label.startsWith(word) ? 2 : label.includes(word) ? 1 : 0), 0) };
		})
		.filter((item) => item.matches)
		.sort((a, b) => b.score - a.score || a.index - b.index)
		.slice(0, max)
		.map((item) => item.entry);
}
