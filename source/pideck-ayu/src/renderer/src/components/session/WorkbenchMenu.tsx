import { type CSSProperties, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, PanelLeft } from "lucide-react";
import { useSessionNavigation } from "../../hooks/useSessionNavigation";
import { useSetAtom } from "jotai";
import { openSettingsAtom } from "../../atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { NATIVE_EDIT_COMMANDS, type NativeEditCommand } from "../../../../shared/editCommands";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { WorkspaceViewMenu } from "./WorkspaceViewMenu";
import type { SessionToolAction } from "./SessionTabsBar";
import type { TerminalTarget } from "../../../../shared/types";
import { WorkbenchGuide } from "../overlays/WorkbenchGuide";

type WorkbenchEditingContext = {
	target: HTMLElement | null;
	range: Range | null;
	inputSelection: { start: number; end: number; direction: "forward" | "backward" | "none" } | null;
};

/** Capture a fresh context, including selected conversation text, without retaining an old editor. */
export function captureWorkbenchEditingContext(active: EventTarget | null, selection: Selection | null): WorkbenchEditingContext {
	const target = active instanceof HTMLElement && (active.isContentEditable || active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) ? active : null;
	const range = selection?.rangeCount ? selection.getRangeAt(0).cloneRange() : null;
	const inputSelection = (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && target.selectionStart !== null && target.selectionEnd !== null ? { start: target.selectionStart, end: target.selectionEnd, direction: target.selectionDirection ?? "none" } : null;
	return { target, range, inputSelection };
}

/** Only a live editable target receives mutating commands; copy can restore ordinary selected text. */
export function restoreWorkbenchEditingContext(context: WorkbenchEditingContext | null, command: NativeEditCommand, selection: Selection | null): boolean {
	const target = context?.target;
	const editable = Boolean(target?.isConnected && (target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement));
	if (command !== "copy" && command !== "selectAll" && !editable) return false;
	if (editable && target?.isContentEditable && context?.range && (!context.range.startContainer.isConnected || !context.range.endContainer.isConnected || !target.contains(context.range.startContainer) || !target.contains(context.range.endContainer))) return false;
	if (editable && target) target.focus();
	if ((target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) && context?.inputSelection && editable) {
		const { start, end, direction } = context.inputSelection;
		try {
			target.setSelectionRange(start, end, direction);
		} catch {
			return false;
		}
	} else if (context?.range?.startContainer.isConnected && context.range.endContainer.isConnected) {
		if (command !== "copy" && target && (!target.contains(context.range.startContainer) || !target.contains(context.range.endContainer))) return false;
		selection?.removeAllRanges();
		selection?.addRange(context.range);
	} else if (command === "copy" && !editable) return false;
	return true;
}

/** Standard workbench menus share the same commands as the visible panel controls. */
export function WorkbenchMenu(props: {
	actions: readonly SessionToolAction[];
	sessionId?: string;
	version: string;
	sidebarVisible: boolean;
	drawerVisible: boolean;
	tabsVisible: boolean;
	onToggleSidebar: () => void;
	onToggleDrawer: () => void;
	onToggleTabs: () => void;
	onNewChat: () => void;
	onExport?: () => void;
	onExportMarkdown?: () => void;
	onNavigateSession?: (id: string) => void;
	terminalTarget?: TerminalTarget;
	terminalProjectId?: string;
	onOpenTerminal?: () => void;
	guideEnabled?: boolean;
}) {
	const navigation = useSessionNavigation(props.sessionId, props.onNavigateSession);
	const openSettings = useSetAtom(openSettingsAtom);
	const editingContext = useRef<WorkbenchEditingContext | null>(null);
	const [guideOpen, setGuideOpen] = useState(false);
	const configureModels = () => openSettings({ tab: "common", pane: "config", configTab: "models" });
	const manageExtensions = () => openSettings({ tab: "common", pane: "config", configTab: "settings", configSection: "extensions" });
	const capture = (active: EventTarget | null) => {
		editingContext.current = captureWorkbenchEditingContext(active, window.getSelection());
	};
	const edit = (command: NativeEditCommand) => {
		const context = editingContext.current;
		window.setTimeout(() => {
			if (restoreWorkbenchEditingContext(context, command, window.getSelection())) void desktopApi.app.edit(command);
		}, 0);
	};
	const trigger = (label: string) => (
		<DropdownMenuTrigger asChild>
			<Button variant="ghost" size="sm" className="h-7 px-2 text-xs">
				{label}
			</Button>
		</DropdownMenuTrigger>
	);
	return (
		<nav
			aria-label={t("workbench.menu")}
			className="workbench-menu relative z-[930] flex h-8 shrink-0 items-center gap-0.5 border-b border-border/30 bg-bg-app pl-[calc(var(--traffic-lights-width,0px)+0.5rem)] pr-2"
			onPointerDownCapture={(event) => {
				// Portal menu-item events bubble through React's nav ancestor, but must not
				// replace the editor selection captured before the menu took focus.
				if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
				if (!event.currentTarget.contains(document.activeElement)) capture(document.activeElement);
			}}
			onFocusCapture={(event) => {
				if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
				// Keyboard focus enters the menu before Enter/ArrowDown opens it.
				if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) capture(event.relatedTarget);
			}}
		>
			<Button variant="ghost" size="icon" className="size-7" title={t("workbench.back")} aria-label={t("workbench.back")} disabled={!navigation.canBack} onClick={navigation.back}>
				<ArrowLeft size={14} />
			</Button>
			<Button variant="ghost" size="icon" className="size-7" title={t("workbench.forward")} aria-label={t("workbench.forward")} disabled={!navigation.canForward} onClick={navigation.forward}>
				<ArrowRight size={14} />
			</Button>
			<Button variant="ghost" size="icon" className="size-7" title={props.sidebarVisible ? t("app.collapseList") : t("app.expandList")} aria-label={props.sidebarVisible ? t("app.collapseList") : t("app.expandList")} aria-pressed={props.sidebarVisible} onClick={props.onToggleSidebar}>
				<PanelLeft size={14} />
			</Button>
			<DropdownMenu>
				{trigger(t("workbench.file"))}
				<DropdownMenuContent align="start">
					<DropdownMenuItem onSelect={props.onNewChat}>{t("app.newSession")}</DropdownMenuItem>
					{props.onExport && <DropdownMenuItem onSelect={props.onExport}>{t("menu.exportHtml")}</DropdownMenuItem>}
					{props.onExportMarkdown && <DropdownMenuItem onSelect={props.onExportMarkdown}>{t("menu.exportMarkdown")}</DropdownMenuItem>}
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => openSettings({ tab: "common" })}>{t("settings.title")}</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => void desktopApi.app.quit()}>{t("workbench.quit")}</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<DropdownMenu>
				{trigger(t("workbench.edit"))}
				<DropdownMenuContent align="start" onCloseAutoFocus={(event) => event.preventDefault()}>
					{NATIVE_EDIT_COMMANDS.map((command) => (
						<DropdownMenuItem key={command} onSelect={() => edit(command)}>
							{t(`workbench.edit.${command}`)}
						</DropdownMenuItem>
					))}
				</DropdownMenuContent>
			</DropdownMenu>
			<WorkspaceViewMenu actions={props.actions} sessionId={props.sessionId} sidebarVisible={props.sidebarVisible} drawerVisible={props.drawerVisible} onToggleSidebar={props.onToggleSidebar} onToggleDrawer={props.onToggleDrawer} tabsVisible={props.tabsVisible} onToggleTabs={props.onToggleTabs} terminalTarget={props.terminalTarget} terminalProjectId={props.terminalProjectId} onOpenTerminal={props.onOpenTerminal} />
			<DropdownMenu>
				{trigger(t("workbench.help"))}
				<DropdownMenuContent align="start">
					<DropdownMenuLabel>Pi DeveAgent · {props.version}</DropdownMenuLabel>
					<DropdownMenuItem onSelect={() => window.setTimeout(() => setGuideOpen(true), 0)} data-testid="help-open-guide">{t("help.guide.title")}</DropdownMenuItem>
					<DropdownMenuItem onSelect={configureModels}>{t("help.models")}</DropdownMenuItem>
					<DropdownMenuItem onSelect={manageExtensions}>{t("help.extensions")}</DropdownMenuItem>
					<DropdownMenuSeparator />
					<DropdownMenuItem onSelect={() => openSettings({ tab: "shortcuts" })}>{t("workbench.shortcuts")}</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => openSettings({ tab: "updates" })}>{t("workbench.about")}</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<div aria-hidden={true} data-testid="window-drag-handle" className="h-full min-w-0 flex-1 self-stretch" style={{ WebkitAppRegion: "drag" } as CSSProperties} />
			<WorkbenchGuide enabled={Boolean(props.guideEnabled)} open={guideOpen} onOpenChange={setGuideOpen} onConfigureModels={configureModels} onManageExtensions={manageExtensions} />
		</nav>
	);
}
