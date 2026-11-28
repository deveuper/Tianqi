export const PROJECT_ICON_IDS = ["folder", "gamepad", "globe", "pen", "code", "film", "music", "briefcase"] as const;
export type ProjectIconId = (typeof PROJECT_ICON_IDS)[number];
export type SidebarProjectAppearance = { icon: ProjectIconId; color: string };

export function normalizeSidebarProjectAppearance(value: unknown): Record<string, SidebarProjectAppearance> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	const result: Record<string, SidebarProjectAppearance> = {};
	for (const [id, candidate] of Object.entries(value).slice(0, 2048)) {
		if (!id || id.length > 128 || /[\u0000-\u001f]/.test(id) || id === "__proto__" || id === "constructor" || !candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
		const icon = "icon" in candidate ? candidate.icon : undefined;
		const color = "color" in candidate ? candidate.color : undefined;
		if (typeof icon !== "string" || !PROJECT_ICON_IDS.some((allowed) => allowed === icon)) continue;
		const validIcon = PROJECT_ICON_IDS.find((allowed) => allowed === icon);
		if (!validIcon) continue;
		result[id] = { icon: validIcon, color: typeof color === "string" && /^#[\da-f]{6}$/i.test(color) ? color.toLowerCase() : "" };
	}
	return result;
}
