import { Bot, Box, Cloud, Code2, Cpu, Database, Layers3, Network, Server, Sparkles, Terminal, Workflow, Zap, type LucideIcon } from "lucide-react";

// CC Switch's original multicolor artwork is bundled locally; no remote icon requests.
const assets = import.meta.glob<string>("../assets/providers/*.{svg,png,jpg,webp}", { eager: true, query: "?url", import: "default" });
const icons = Object.fromEntries(Object.entries(assets).map(([path, url]) => [path.replace(/^.*\//, "").replace(/\.[^.]+$/, ""), url]));
const SIMPLE_ICONS: Record<string, LucideIcon> = { bot: Bot, box: Box, cloud: Cloud, code: Code2, cpu: Cpu, database: Database, layers: Layers3, network: Network, server: Server, sparkles: Sparkles, terminal: Terminal, workflow: Workflow, zap: Zap };

/** Preserve brand colors instead of flattening every mark into a monochrome mask. */
export function ProviderPresetIcon({ icon, tint, colorKey, size = 28 }: { icon: string; tint?: string; colorKey?: string; size?: number }) {
	const url = icons[icon];
	if (url)
		return (
			<span aria-hidden="true" className="inline-grid shrink-0 place-items-center rounded-md bg-white p-0.5" style={{ width: size, height: size }}>
				<img src={url} alt="" className="size-full object-contain" />
			</span>
		);
	const Icon = SIMPLE_ICONS[icon] ?? Server;
	return (
		<span aria-hidden="true" className="inline-grid shrink-0 place-items-center rounded-md bg-muted" style={{ width: size, height: size, color: tint || "var(--color-text-secondary)" }}>
			{icon === "server" && colorKey ? <span className="text-xs font-semibold">{colorKey.replace(/^cc-/, "").slice(0, 2).toUpperCase()}</span> : <Icon size={Math.round(size * 0.65)} strokeWidth={1.8} />}
		</span>
	);
}
