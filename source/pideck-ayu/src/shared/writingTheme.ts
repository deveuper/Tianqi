/** These desktop skins do not change the official Pi terminal theme. */
export function isWritingTheme(id: string): boolean {
	return id === "parchment-light" || id === "parchment-deep" || id === "eye-care-light" || id === "eye-care-green" || id === "lavender" || id === "rose-paper";
}

export function normalizeThemeColorIntensity(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value))) : 100;
}

export function normalizeThemeSurfaceTint(value: unknown): string {
	return typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

/** Keep a dark or saturated color picker choice from making paper text unreadable. */
export function readablePaperTint(value: unknown): string {
	const hex = normalizeThemeSurfaceTint(value);
	if (!hex) return "";
	const channels = [1, 3, 5].map((offset) => Math.round(255 * 0.78 + parseInt(hex.slice(offset, offset + 2), 16) * 0.22));
	return `#${channels.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
}
