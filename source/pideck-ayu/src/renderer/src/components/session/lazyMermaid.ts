import type { DiagramPlugin } from "@streamdown/mermaid";

/** Keep the official plugin, but load its diagram engine only when a diagram renders. */
export const mermaid: DiagramPlugin = {
	name: "mermaid",
	type: "diagram",
	language: "mermaid",
	getMermaid(config) {
		let currentConfig = config;
		return {
			initialize(nextConfig) {
				currentConfig = nextConfig;
			},
			async render(id, source) {
				const plugin = await import("@streamdown/mermaid");
				return plugin.mermaid.getMermaid(currentConfig).render(id, source);
			},
		};
	},
};
