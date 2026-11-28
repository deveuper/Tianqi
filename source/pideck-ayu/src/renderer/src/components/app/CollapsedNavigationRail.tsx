import { useSetAtom } from "jotai";
import { workspaceIcons } from "./workspaceIcons";
import { openSettingsAtom, openAutomationModalAtom } from "../../atoms";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DeveAgentMark } from "./DeveAgentMark";
import { ResourceHubNavigation } from "../sidebar/ResourceHubNavigation";

const { Add: Plus, Settings, Clock } = workspaceIcons;

export function CollapsedNavigationRail({ onExpand, onNewChat }: { onExpand: () => void; onNewChat: () => void }) {
	const openSettings = useSetAtom(openSettingsAtom);
	const openAutomation = useSetAtom(openAutomationModalAtom);
	return <aside className="collapsed-navigation-rail flex w-11 shrink-0 flex-col items-center gap-2 border-r border-border/40 bg-background py-3" aria-label={t("view.sidebar")}>
		<Button size="icon-sm" variant="ghost" onClick={onExpand} title={t("app.expandList")} aria-label={t("app.expandList")} data-testid="rail-home"><DeveAgentMark size={24} /></Button>
		<Button size="icon-sm" variant="ghost" onClick={onNewChat} title={t("app.newSession")} aria-label={t("app.newSession")}><Plus size={16} /></Button>
		<Button size="icon-sm" variant="ghost" onClick={() => openAutomation()} title={t("automation.title")} aria-label={t("automation.title")}><Clock size={16} /></Button>
		<ResourceHubNavigation compact />
		<div className="flex-1" />
		<Button size="icon-sm" variant="ghost" onClick={() => openSettings({ tab: "common" })} title={t("settings.title")} aria-label={t("settings.title")}><Settings size={16} /></Button>
	</aside>;
}
