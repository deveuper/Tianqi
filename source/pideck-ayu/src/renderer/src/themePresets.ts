import type { AppAccentMode, AppSkinId } from "../../shared/types/settings";
import type { TranslationKey } from "./i18n";

/**
 * 主题色预设（UI 主题扩展点）。
 *
 * 扩展自制主题的方式：
 * 1. 在 foundation.css 新增 `:root[data-accent="<id>"]`（及 dark 变体）覆盖
 *    --color-accent/-strong/-soft 与 --color-logo-green* 系列；
 * 2. 在这里的 ACCENT_PRESETS 追加一条（id/label/色值预览）。
 * 两处同步后，设置页「主题色」下拉即自动出现新选项，无需改业务代码。
 *
 * 注：外观主题（SKIN_PRESETS）上线后，accent 不再作为独立下拉暴露在设置页，
 * 仅保留为自定义主题（themeSkin="custom"）与旧版数据的兼容字段。
 */
export type AccentPreset = {
	id: AppAccentMode;
	labelKey: TranslationKey;
	/** 预览色（设置页色块展示） */
	preview: string;
};

export const ACCENT_PRESETS: readonly AccentPreset[] = [
	// The factory preset uses the same slate-blue accent as the default canvas.
	{ id: "default", labelKey: "settings.accent.default", preview: "#354994" },
	// 绿色预览与 foundation.css 的森系绿主色保持一致（#4a7854，参考 Proma 森息配色）。
	{ id: "green", labelKey: "settings.accent.green", preview: "#4a7854" },
	{ id: "blue", labelKey: "settings.accent.blue", preview: "#2563eb" },
	{ id: "purple", labelKey: "settings.accent.purple", preview: "#7c3aed" },
	{ id: "amber", labelKey: "settings.accent.amber", preview: "#b45309" },
	{ id: "rose", labelKey: "settings.accent.rose", preview: "#e11d48" },
];

export const DEFAULT_ACCENT: AppAccentMode = "default";

/**
 * 外观主题（皮肤）预设：每套主题 = 一套协调的完整外观，
 * 覆盖表面/边框/文字/会话面板色板 + 自带推荐主色（accent），并自动适配浅色/暗色。
 *
 * 扩展方式：
 * 1. 在 foundation.css 新增 `:root[data-appearance="<id>"]`（及
 *    `:root[data-theme="dark"][data-appearance="<id>"]`）表面/文字/边框/会话面板色板块；
 * 2. 在这里的 SKIN_PRESETS 追加一条（id/labelKey/descKey/accent/preview/previewSurfaces）。
 * 两处同步后，设置页「外观主题」选择器自动出现新项。
 *
 * 渲染分工（保持单一事实源）：
 * - 表面/边框/文字/会话面板色板：CSS `[data-appearance="<id>"]` 块（foundation.css），
 *   本文件不再重复存一份色值（避免两份色板漂移）；
 * - 主色：经 `data-accent` 联动——选择外观主题时设置页同时写入本次的 accent 字段，
 *   复用既有 `:root[data-accent="…"]` 各主色块；
 * - classic-green is the stored ID of the factory workspace palette.
 * - fresh-green 为全屏森系绿主题：纸感浅绿表面 + 鼠尾草绿主色（CSS 覆盖块），
 *   主色 = data-accent="green"（#4a7854）。
 *
 * 自定义主题：themeSkin="custom" 时，App.tsx 将 customThemeOverrides 叠加应用；
 * 背景图走 backgroundImage / backgroundImageOpacity 设置项。
 */
export type SkinPreset = {
	id: AppSkinId;
	labelKey: TranslationKey;
	/** 主题一句话描述（设置页卡片悬浮提示） */
	descKey: TranslationKey;
	/** 外观主题推荐主色（AppAccentMode），选择该主题时 UI 联动写入 settings.accent */
	accent: AppAccentMode;
	/** 预览主色（设置页主题卡片主色块） */
	preview: string;
	/** 设置页主题卡片预览用的表面色块（浅色观感） */
	previewSurfaces: {
		background: string;
		sidebar: string;
		panel: string;
		accent: string;
		border: string;
	};
};

export const SKIN_PRESETS: readonly SkinPreset[] = [
	{
		id: "classic-green",
		labelKey: "settings.skin.classicGreen",
		descKey: "settings.skin.classicGreenDesc",
		accent: "default",
		preview: "#f6f4ef",
		previewSurfaces: {
			background: "#f6f4ef",
			sidebar: "#ecedf1",
			panel: "#f8f6f1",
			accent: "#354994",
			border: "#d3d5df",
		},
	},
	{
		id: "lavender",
		labelKey: "settings.skin.lavender",
		descKey: "settings.skin.lavenderDesc",
		accent: "purple",
		preview: "#f4f1f9",
		previewSurfaces: { background: "#f4f1f9", sidebar: "#ebe6f2", panel: "#fcfaff", accent: "#7c3aed", border: "#ddd4ea" },
	},
	{
		id: "rose-paper",
		labelKey: "settings.skin.rosePaper",
		descKey: "settings.skin.rosePaperDesc",
		accent: "rose",
		preview: "#faf1f0",
		previewSurfaces: { background: "#faf1f0", sidebar: "#f1e4e1", panel: "#fffaf8", accent: "#e11d48", border: "#e4d1cc" },
	},
	{
		id: "parchment-light",
		labelKey: "settings.skin.parchmentLight",
		descKey: "settings.skin.parchmentLightDesc",
		accent: "amber",
		preview: "#f6ecd6",
		previewSurfaces: { background: "#f6ecd6", sidebar: "#eee0c0", panel: "#fbf4e5", accent: "#b45309", border: "#d9c8a4" },
	},
	{
		id: "parchment-deep",
		labelKey: "settings.skin.parchmentDeep",
		descKey: "settings.skin.parchmentDeepDesc",
		accent: "amber",
		preview: "#e8d3ad",
		previewSurfaces: { background: "#e8d3ad", sidebar: "#deca9f", panel: "#f1e2c6", accent: "#b45309", border: "#c3ab80" },
	},
	{
		id: "eye-care-light",
		labelKey: "settings.skin.eyeCareLight",
		descKey: "settings.skin.eyeCareLightDesc",
		accent: "green",
		preview: "#eef5e9",
		previewSurfaces: { background: "#eef5e9", sidebar: "#e1eedb", panel: "#f5f9f0", accent: "#4a7854", border: "#c8d8c0" },
	},
	{
		id: "eye-care-green",
		labelKey: "settings.skin.eyeCareGreen",
		descKey: "settings.skin.eyeCareGreenDesc",
		accent: "green",
		preview: "#dceaca",
		previewSurfaces: { background: "#dceaca", sidebar: "#ccdfb9", panel: "#e7f1da", accent: "#4a7854", border: "#aec699" },
	},
	{
		id: "fresh-green",
		labelKey: "settings.skin.freshGreen",
		descKey: "settings.skin.freshGreenDesc",
		// 全屏森系绿：纸感浅绿表面 + 鼠尾草绿主色（参考 Proma theme-forest-light），
		// 主色 = data-accent="green"（#4a7854）。
		accent: "green",
		preview: "#f6f7f2",
		previewSurfaces: {
			background: "#f6f7f2",
			sidebar: "#ecefe6",
			panel: "#f6f7f2",
			accent: "#4a7854",
			border: "#c8cfbf",
		},
	},
	{
		id: "graphite",
		labelKey: "settings.skin.graphite",
		descKey: "settings.skin.graphiteDesc",
		accent: "default",
		preview: "#e2e2e2",
		previewSurfaces: {
			background: "#ececec",
			sidebar: "#e3e3e3",
			panel: "#f8f8f8",
			accent: "#18181b",
			border: "#d0d0d0",
		},
	},
	{
		id: "sea-blue",
		labelKey: "settings.skin.seaBlue",
		descKey: "settings.skin.seaBlueDesc",
		accent: "blue",
		preview: "#eaf3fb",
		previewSurfaces: {
			background: "#eef5fb",
			sidebar: "#e4eef7",
			panel: "#ffffff",
			accent: "#2563eb",
			border: "#d3e1ec",
		},
	},
	{
		id: "warm-beige",
		labelKey: "settings.skin.warmBeige",
		descKey: "settings.skin.warmBeigeDesc",
		accent: "amber",
		preview: "#f6f1e8",
		previewSurfaces: {
			background: "#f7f2ea",
			sidebar: "#f0e9dd",
			panel: "#fffdf8",
			accent: "#b45309",
			border: "#ded2bf",
		},
	},
];

/** 出厂外观主题：classic-green（中性黑白灰，与旧版出厂观感一致） */
export const DEFAULT_SKIN: AppSkinId = "classic-green";
