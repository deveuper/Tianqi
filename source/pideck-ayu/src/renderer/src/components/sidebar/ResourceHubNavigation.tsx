import { useEffect, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { ArrowLeft, RefreshCw } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { extensionInventoryRevisionAtom } from "../../atoms/extension-inventory-atoms";
import { openResourceHubAtom, resourceHubTargetAtom, resourceHubInventoryRevisionAtom, type ResourceHubTab } from "../../atoms/resource-hub-atoms";
import { Button } from "../ui-shadcn/button";
import { cn } from "../../lib/utils";

const { Mcp: PlugZap, Plugins: Puzzle, Skills: Sparkles } = workspaceIcons;

const entries = [
	{ tab: "extensions", Icon: Puzzle, label: "resourceHub.plugins" },
	{ tab: "skills", Icon: Sparkles, label: "resourceHub.skills" },
	{ tab: "mcp", Icon: PlugZap, label: "resourceHub.mcp" },
] as const;

/** Both rail sizes use the same Pi settings/store route, never a separate installer. */
export function ResourceHubNavigation({ compact = false }: { compact?: boolean }) {
	const target = useAtomValue(resourceHubTargetAtom);
	const openResourceHub = useSetAtom(openResourceHubAtom);
	return <nav className={cn("flex shrink-0 gap-0.5", compact ? "flex-col items-center" : "w-full items-center")} aria-label={t("resourceHub.title")}>
		{entries.map(({ tab, Icon, label }) => <Button key={tab} variant="ghost" size={compact ? "icon-sm" : "sm"} className={cn(compact ? "" : "min-w-0 flex-1 gap-1 px-1 text-xs", target?.tab === tab && "bg-bg-active text-foreground")} onClick={() => openResourceHub({ tab, view: "store" })} title={t(label)} aria-label={t(label)} aria-pressed={target?.tab === tab}>
			<Icon className="size-3.5 shrink-0" aria-hidden="true" />{!compact && <span>{t(label)}</span>}
		</Button>)}
	</nav>;
}

export function ResourceHubSidebar() {
	const target = useAtomValue(resourceHubTargetAtom);
	const openResourceHub = useSetAtom(openResourceHubAtom);
	const revision = useAtomValue(resourceHubInventoryRevisionAtom);
	const extensionRevision = useAtomValue(extensionInventoryRevisionAtom);
	const [refresh, setRefresh] = useState(0);
	const [inventory, setInventory] = useState<{ tab: ResourceHubTab; rows: Array<{ id: string; name: string; state: "enabled" | "disabled" | "incomplete" }>; error?: string } | null>(null);
	useEffect(() => {
		const tab = target?.tab;
		if (!tab) return;
		let active = true;
		const load = async () => {
			if (tab === "extensions") {
				const result = await desktopApi.extensions.list();
				return result.extensions.map((item) => ({ id: item.id, name: item.packageName ?? item.source.replace(/^(npm:|file:)/, "").split(/[\\/]/).pop() ?? item.source, state: item.loadError ? "incomplete" as const : item.enabled === false ? "disabled" as const : "enabled" as const }));
			}
			if (tab === "skills") {
				const result = await desktopApi.skills.list();
				return result.skills.map((item) => ({ id: item.id, name: item.name, state: !item.valid ? "incomplete" as const : item.enabled ? "enabled" as const : "disabled" as const }));
			}
			const result = await desktopApi.config.getMcp();
			if (result.writableError) throw new Error(result.writableError);
			return result.servers.map((item) => ({ id: item.name, name: item.name, state: item.definition.disabled ? "disabled" as const : "enabled" as const }));
		};
		void load().then((rows) => { if (active) setInventory({ tab, rows }); }).catch(() => { if (active) setInventory({ tab, rows: [], error: t("resourceHub.readFailed") }); });
		return () => { active = false; };
	}, [target?.tab, refresh, revision, extensionRevision]);
	if (!target) return null;
	const current = inventory?.tab === target.tab ? inventory : null;
	const Icon = entries.find((entry) => entry.tab === target.tab)!.Icon;
	return <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2" data-testid="resource-hub-sidebar">
		<Button variant="ghost" className="h-8 justify-start gap-2 px-2" onClick={() => openResourceHub(null)}><ArrowLeft className="size-3.5" />{t("resourceHub.back")}</Button>
		<ResourceHubNavigation />
		<div className="flex items-center gap-1 border-t border-border/40 px-2 pt-2">
			<span className="text-xs text-muted-foreground">{t(target.tab === "mcp" ? "resourceHub.configured" : "resourceHub.installed")}</span>
			<Button variant="ghost" size="icon-xs" className="ml-auto" onClick={() => setRefresh((value) => value + 1)} title={t("common.refresh")} aria-label={t("common.refresh")}><RefreshCw className="size-3" /></Button>
		</div>
		<div className="min-h-0 flex-1 overflow-y-auto">
			{!current ? <p className="px-2 py-2 text-xs text-muted-foreground">{t("common.loading")}</p> : current.error ? <p className="px-2 py-2 text-xs text-muted-foreground">{current.error}</p> : current.rows.length === 0 ? <p className="px-2 py-2 text-xs text-muted-foreground">{t("resourceHub.empty")}</p> : current.rows.map((item) => <Button key={item.id} variant="ghost" className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal" title={`${item.name} · ${t(item.state === "enabled" ? "resourceHub.enabled" : item.state === "disabled" ? "resourceHub.disabled" : "resourceHub.incomplete")}`} onClick={() => openResourceHub({ tab: target.tab, view: "local" })}>
				<Icon className="size-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 truncate">{item.name}</span>{item.state !== "enabled" && <span className={cn("ml-auto size-1.5 shrink-0 rounded-full", item.state === "incomplete" ? "bg-amber-500" : "bg-muted-foreground/40")} aria-label={t(item.state === "incomplete" ? "resourceHub.incomplete" : "resourceHub.disabled")} />}
			</Button>)}
		</div>
	</div>;
}
