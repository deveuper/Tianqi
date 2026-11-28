/** Display preferences never change the provider identity used for credentials or requests. */
export function normalizeProviderDisplayLabels(value: unknown): Record<string, string> {
	if (!value || typeof value !== "object" || Array.isArray(value)) return {};
	return Object.fromEntries(
		Object.entries(value)
			.filter(([key, label]) => key.length > 0 && key.length <= 128 && !/[\u0000-\u001f]/.test(key) && typeof label === "string" && label.trim().length > 0 && label.trim().length <= 64 && !/[\u0000-\u001f]/.test(label))
			.slice(0, 512)
			.map(([key, label]) => [key, (label as string).trim()]),
	);
}

export function normalizeHiddenProviderLabels(value: unknown): string[] {
	return Array.isArray(value) ? [...new Set(value.filter((key): key is string => typeof key === "string" && key.length > 0 && key.length <= 128 && !/[\u0000-\u001f]/.test(key)))].slice(0, 512) : [];
}
