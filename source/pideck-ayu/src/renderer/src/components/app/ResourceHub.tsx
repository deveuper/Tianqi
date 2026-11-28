import { useEffect, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { ArrowLeft } from "lucide-react";
import type { Project } from "../../../../shared/types";
import { ConfigPane, type ConfigPaneHandle, type ConfigPaneState } from "../../ConfigModal";
import { resourceHubTargetAtom, resourceHubLeaveGuardAtom, openResourceHubAtom, resourceHubInventoryRevisionAtom } from "../../atoms/resource-hub-atoms";
import { Button } from "../ui-shadcn/button";
import { t } from "../../i18n";
import { workspaceIcons } from "./workspaceIcons";

export function ResourceHub(props: { projectId?: string; projectKind?: Project["kind"]; projectName?: string; projects: Array<{ id: string; name: string; kind?: Project["kind"] }> }) {
	const target = useAtomValue(resourceHubTargetAtom);
	const openResourceHub = useSetAtom(openResourceHubAtom);
	const setLeaveGuard = useSetAtom(resourceHubLeaveGuardAtom);
	const refreshInventory = useSetAtom(resourceHubInventoryRevisionAtom);
	const paneRef = useRef<ConfigPaneHandle>(null);
	const [paneState, setPaneState] = useState<ConfigPaneState | null>(null);
	useEffect(() => {
		setLeaveGuard(() => (navigate: () => void, onCancel?: () => void) => { if (paneRef.current) paneRef.current.requestLeave(navigate, onCancel); else navigate(); });
		return () => setLeaveGuard(null);
	}, [setLeaveGuard]);
	if (!target) return null;
	const Icon = target.tab === "extensions" ? workspaceIcons.Plugins : target.tab === "skills" ? workspaceIcons.Skills : workspaceIcons.Mcp;
	const title = t(target.tab === "extensions" ? "resourceHub.plugins" : target.tab === "skills" ? "resourceHub.skills" : "resourceHub.mcp");
	return <section className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-background" aria-label={title} data-testid="resource-hub">
		<header className="workspace-resource-header flex shrink-0 items-center gap-2 border-b border-border/40 px-4 py-3">
			<Button variant="ghost" size="icon-sm" onClick={() => openResourceHub(null)} aria-label={t("common.back")}><ArrowLeft className="size-4" /></Button>
			<Icon className="size-4 text-muted-foreground" aria-hidden="true" /><h1 className="text-base font-semibold">{title}</h1>
			{paneState?.hasDirty && <span className="size-1.5 rounded-full bg-amber-500" aria-label={t("config.dirtyTooltip")} />}
			{target.tab === "mcp" || paneState?.hasDirty ? <Button className="ml-auto" size="sm" disabled={paneState?.saving} onClick={() => void paneRef.current?.saveCurrent()}>{paneState?.saving ? t("common.saving") : t("common.save")}</Button> : null}
		</header>
		<ConfigPane ref={paneRef} {...props} onClose={() => openResourceHub(null)} onRequestClose={() => openResourceHub(null)} onSaved={() => refreshInventory((revision) => revision + 1)} onStateChange={setPaneState} focusConfigSection={target.tab === "mcp" ? undefined : target.tab} focusConfigTab={target.tab === "mcp" ? "mcp" : undefined} focusResourceView={target.view ?? "store"} hideNavigation />
	</section>;
}
