import { useEffect, useState } from "react";
import { Check, ChevronDown, ListTodo, PanelLeft, PanelRight, TerminalSquare } from "lucide-react";
import { useSetAtom } from "jotai";
import { sessionTaskActivityOpenAtomFamily } from "../../atoms/subagent-panel-atoms";
import { useShortcutBindings } from "../../hooks/useShortcutBindings";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import type { SessionToolAction } from "./SessionTabsBar";
import type { TerminalCliId, TerminalCliProgram, TerminalTarget } from "../../../../shared/types";
import { desktopApi } from "../../desktopApi";
import { showNotice } from "../../utils/notice";

export function WorkspaceViewMenu({ actions, sessionId, sidebarVisible, drawerVisible, onToggleSidebar, onToggleDrawer, panelOnly = false, tabsVisible, onToggleTabs, terminalTarget, terminalProjectId, onOpenTerminal }: {
	actions: readonly SessionToolAction[];
	sessionId?: string | null;
	sidebarVisible: boolean;
	drawerVisible: boolean;
	onToggleSidebar?: () => void;
	onToggleDrawer?: () => void;
	panelOnly?: boolean;
	tabsVisible?: boolean;
	onToggleTabs?: () => void;
	terminalTarget?: TerminalTarget;
	terminalProjectId?: string;
	onOpenTerminal?: () => void;
}) {
	const { bindings } = useShortcutBindings();
	const setSummaryOpen = useSetAtom(sessionTaskActivityOpenAtomFamily(sessionId ?? ""));
	const [open, setOpen] = useState(false);
	const [programs, setPrograms] = useState<TerminalCliProgram[]>([]);
	const [loadingPrograms, setLoadingPrograms] = useState(false);
	const [launching, setLaunching] = useState(false);
	useEffect(() => {
		if (!open || !terminalTarget) return;
		let cancelled = false;
		setLoadingPrograms(true);
		void desktopApi.terminal.programs().then((list) => { if (!cancelled) setPrograms(list); }).catch((error) => {
			if (!cancelled) { setPrograms([]); showNotice(String(error), 4000, "error"); }
		}).finally(() => { if (!cancelled) setLoadingPrograms(false); });
		return () => { cancelled = true; };
	}, [open, terminalTarget]);
	async function launch(id: TerminalCliId) {
		if (!terminalTarget || launching) return;
		setLaunching(true);
		try {
			onOpenTerminal?.();
			await desktopApi.terminal.launch(terminalTarget, id, undefined, true, terminalProjectId);
		} catch (error) {
			showNotice(String(error), 4000, "error");
		} finally {
			setLaunching(false);
		}
	}
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" className={panelOnly ? "h-7 w-4 px-0" : "h-7 px-2 text-xs"} aria-label={t(panelOnly ? "view.chooseRightPanel" : "view.title")} data-testid={panelOnly ? "right-panel-menu-trigger" : "view-menu-trigger"}>{panelOnly ? <ChevronDown size={11} /> : t("view.title")}</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="min-w-56">
				{onToggleTabs && <DropdownMenuItem onSelect={onToggleTabs}><PanelLeft size={14} /><span>{t("workbench.tabs")}</span>{tabsVisible && <Check className="ml-auto size-3.5" />}</DropdownMenuItem>}
				{onToggleSidebar && <DropdownMenuItem onSelect={onToggleSidebar}><PanelLeft size={14} /><span>{t("view.sidebar")}</span>{sidebarVisible && <Check className="ml-auto size-3.5" />}<DropdownMenuShortcut>{bindings?.toggleSidebar}</DropdownMenuShortcut></DropdownMenuItem>}
				{onToggleDrawer && <DropdownMenuItem onSelect={onToggleDrawer}><PanelRight size={14} /><span>{t("view.rightPanel")}</span>{drawerVisible && <Check className="ml-auto size-3.5" />}<DropdownMenuShortcut>{bindings?.toggleRightPanel}</DropdownMenuShortcut></DropdownMenuItem>}
				{/* Let the menu release its focus layer before opening the header popover. */}
				{sessionId && <DropdownMenuItem onSelect={() => window.setTimeout(() => setSummaryOpen(true), 0)}><ListTodo size={14} /><span>{t("sessionTask.open")}</span></DropdownMenuItem>}
				<DropdownMenuSeparator />
				<DropdownMenuLabel>{t("view.panels")}</DropdownMenuLabel>
				{actions.map((action) => <DropdownMenuItem key={action.id} onClick={action.onClick} data-testid={`view-toggle-${action.id}`}>
					{action.icon}<span>{action.label}</span>{action.active && <Check className="ml-auto size-3.5" />}
					{action.id === "terminal" && <DropdownMenuShortcut>{bindings?.toggleTerminal}</DropdownMenuShortcut>}
					{action.id === "openTerminal" && <DropdownMenuShortcut>{bindings?.openTerminal}</DropdownMenuShortcut>}
				</DropdownMenuItem>)}
				{terminalTarget && onOpenTerminal && <>
					<DropdownMenuSeparator />
					<DropdownMenuLabel>{t("view.cliTerminals")}</DropdownMenuLabel>
					{(["pi", "codex", "claude"] as const).map((id) => {
						const program = programs.find((item) => item.id === id);
						return <DropdownMenuItem key={id} disabled={loadingPrograms || launching || !program?.available} onSelect={() => void launch(id)} data-testid={`view-cli-${id}`}>
							<TerminalSquare size={14} /><span>{t(`view.cli.${id}`)}</span>
							{!loadingPrograms && !program?.available && <span className="ml-auto text-xs text-muted-foreground">{t("terminal.cliMissing")}</span>}
						</DropdownMenuItem>;
					})}
				</>}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
