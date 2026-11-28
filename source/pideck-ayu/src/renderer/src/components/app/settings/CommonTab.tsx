import { memo, useEffect, useState, type Ref } from "react";
import type { AppSettings } from "../../../../../shared/types";
import { t, getI18nLocale } from "../../../i18n";
import type { DesktopMcpStatus } from "../../../../../shared/types/desktopMcp";
import { desktopApi } from "../../../desktopApi";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { Input } from "../../ui-shadcn/input";
import { SettingsSection } from "./SettingsStorageTab";
import { DirtyMarker, SettingBox, SettingRow, SettingSwitchRow } from "./SettingRows";
import { VoiceTranscriptionSettingsSection, type VoiceTranscriptionSettingsHandle } from "./VoiceTranscriptionSettingsSection";
import { QuickTaskMenuSetting } from "./QuickTaskMenuSetting";
import { QuickMessagesSetting } from "./QuickMessagesSetting";
import { SettingsQuickAccess } from "./SettingsQuickSearch";
import type { LocalModelsController } from "../../../hooks/useLocalModels";

type CommonTabProps = {
	draft: AppSettings;
	updateDraft: (patch: Partial<AppSettings>) => void;
	isDirty: (field: keyof AppSettings) => boolean;
	voiceRef?: Ref<VoiceTranscriptionSettingsHandle>;
	onVoiceDirtyChange?: (dirty: boolean) => void;
	localModels: LocalModelsController;
};

/** 下拉选项：disabled 可选（SelectItem 透传） */
type SelectOption = { value: string; label: string; disabled?: boolean };

/**
 * 设置弹框「常用设置」tab：语言/会话/窗口（Git 分区已拆为独立 tab，通知已拆为独立「通知设置」tab）。
 * 独立组件 + memo：切换 tab 或壳层无关状态变化时不重渲染本 tab。
 */
export const CommonTab = memo(function CommonTab(props: CommonTabProps) {
	const { draft, updateDraft, isDirty, localModels } = props;
	const mcpCopy = getI18nLocale() === "zh-CN" ? {
		title: "MCP 自动化", description: "让 AI 通过 MCP 操作会话、模型和工具，无需占用鼠标或截屏。默认关闭，保存后生效。",
		enable: "启用桌面 MCP", write: "允许修改与执行", writeHint: "开启后可创建会话、发送任务、修改配置和文件；仍遵守当前会话的审批策略。",
		refresh: "刷新连接状态", checking: "正在检查…", off: "已关闭", read: "已启用 · 只读", writable: "已启用 · 可修改", failed: "无法读取连接状态", connect: "MCP 客户端配置", connection: "仅用于本机连接；连接文件含授权信息，请勿上传或分享。",
	} : {
		title: "MCP automation", description: "Let AI manage chats, models and tools through MCP without screenshots or mouse control. Off by default; save to apply.",
		enable: "Enable desktop MCP", write: "Allow changes and execution", writeHint: "Allows creating chats, sending tasks and changing settings or files. The chat's approval policy still applies.",
		refresh: "Refresh connection status", checking: "Checking…", off: "Disabled", read: "Enabled · Read only", writable: "Enabled · Changes allowed", failed: "Cannot read connection status", connect: "MCP client configuration", connection: "For local connections only. The connection file contains authorization data; do not upload or share it.",
	};
	const [mcpStatus, setMcpStatus] = useState<DesktopMcpStatus | null>(null);
	const [mcpError, setMcpError] = useState(false);
	const [mcpBusy, setMcpBusy] = useState(false);
	const mcpDirty = isDirty("desktopMcpEnabled") || isDirty("desktopMcpAllowWrites");
	const refreshMcpStatus = () => {
		setMcpBusy(true);
		void desktopApi.settings.desktopMcpStatus().then((status) => { setMcpStatus(status); setMcpError(false); }).catch(() => setMcpError(true)).finally(() => setMcpBusy(false));
	};
	useEffect(() => {
		if (mcpDirty) return;
		let cancelled = false;
		void desktopApi.settings.desktopMcpStatus().then((status) => { if (!cancelled) { setMcpStatus(status); setMcpError(false); } }).catch(() => { if (!cancelled) setMcpError(true); });
		return () => { cancelled = true; };
	}, [mcpDirty, draft.desktopMcpEnabled, draft.desktopMcpAllowWrites]);
	const languageOptions: SelectOption[] = [
		{ value: "system", label: t("settings.languageSystem") },
		{ value: "zh-CN", label: t("settings.languageZh") },
		{ value: "en-US", label: t("settings.languageEn") },
		{ value: "pseudo", label: t("settings.languagePseudo") },
	];
	const sendShortcutOptions: SelectOption[] = [
		{ value: "enter-send", label: t("settings.sendShortcut.enter") },
		{ value: "ctrl-enter-send", label: t("settings.sendShortcut.ctrl") },
		{ value: "shift-enter-send", label: t("settings.sendShortcut.shift") },
	];
	const linkOpenModeOptions: SelectOption[] = [
		{ value: "external", label: t("settings.linkOpenMode.external") },
		{ value: "internal", label: t("settings.linkOpenMode.internal") },
	];
	const workspaceContentOpenModeOptions: SelectOption[] = [
		{ value: "split", label: t("settings.workspaceContentOpenMode.split") },
		{ value: "maximize", label: t("settings.workspaceContentOpenMode.maximize") },
	];
	const busySendDeliveryOptions: SelectOption[] = [
		{ value: "steer", label: t("settings.busySendDeliverySteer") },
		{ value: "followUp", label: t("settings.busySendDeliveryFollowUp") },
	];
	const startupWindowModeOptions: SelectOption[] = [
		{ value: "last", label: t("settings.startupWindow.last") },
		{ value: "maximized", label: t("settings.startupWindow.maximized") },
		{ value: "normal-large", label: t("settings.startupWindow.large") },
		{ value: "normal-medium", label: t("settings.startupWindow.medium") },
		{ value: "normal-compact", label: t("settings.startupWindow.compact") },
		{ value: "fullscreen", label: t("settings.startupWindow.fullscreen") },
	];

	const [shellMenuState, setShellMenuState] = useState<{
		supported: boolean;
		registered: boolean;
	} | null>(null);
	// 右键菜单是系统级即时副作用：不走 draft 保存（注册表 = 真相源），
	// 挂载时查询一次，切换时直接写 HKCU 并回查真实状态，失败时保留原状态。
	const [shellMenuBusy, setShellMenuBusy] = useState(false);
	const [shellMenuError, setShellMenuError] = useState<string | null>(null);
	useEffect(() => {
		let cancelled = false;
		void desktopApi.shellMenu
			.getState()
			.then((state) => {
				if (!cancelled) {
					setShellMenuState(state);
					setShellMenuError(null);
				}
			})
			.catch((error) => {
				if (!cancelled) {
					setShellMenuState(null);
					setShellMenuError(error instanceof Error ? error.message : String(error));
				}
			});
		return () => {
			cancelled = true;
		};
	}, []);
	const toggleShellMenu = (enabled: boolean) => {
		if (shellMenuBusy) return;
		setShellMenuBusy(true);
		setShellMenuError(null);
		void desktopApi.shellMenu
			.setEnabled(enabled)
			.then((state) => setShellMenuState(state))
			.catch((error: unknown) => {
				// 回查一次真实状态，避免开关显示与注册表不一致（如写失败）
				void desktopApi.shellMenu
					.getState()
					.then(setShellMenuState)
					.catch(() => undefined);
				setShellMenuError(error instanceof Error ? error.message : String(error));
			})
			.finally(() => setShellMenuBusy(false));
	};

	return (
		<>
			<SettingsQuickAccess localModelsEnabled={localModels.state?.config.enabled ?? false} />
			{/* 语言（单行分区：行标题即一级标题，内容行入淡色框） */}
			<SettingBox>
				<SettingRow
					level={1}
					title={
						<>
							<span>{t("settings.language")}</span>
							<DirtyMarker dirty={isDirty("language")} label={t("settings.language")} />
						</>
					}
					alignEnd={false}
				>
					<Select value={draft.language} onValueChange={(value) => updateDraft({ language: value as AppSettings["language"] })}>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{languageOptions.map((option) => (
								<SelectItem key={option.value} value={option.value} disabled={option.disabled}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
			</SettingBox>

			<VoiceTranscriptionSettingsSection ref={props.voiceRef} onDirtyChange={props.onVoiceDirtyChange} />
			<SettingsSection title={mcpCopy.title} description={mcpCopy.description}>
				<SettingSwitchRow title={mcpCopy.enable} checked={draft.desktopMcpEnabled === true} dirty={isDirty("desktopMcpEnabled")} onChange={(enabled) => updateDraft({ desktopMcpEnabled: enabled })} />
				<SettingSwitchRow title={mcpCopy.write} description={mcpCopy.writeHint} checked={draft.desktopMcpAllowWrites === true} dirty={isDirty("desktopMcpAllowWrites")} disabled={draft.desktopMcpEnabled !== true} onChange={(allowWrites) => updateDraft({ desktopMcpAllowWrites: allowWrites })} />
				<div className="flex items-center justify-between gap-3 px-1 py-2">
					<span role={mcpError ? "alert" : "status"} className="text-xs text-muted-foreground">{mcpError ? mcpCopy.failed : mcpStatus ? mcpStatus.running ? mcpStatus.allowWrites ? mcpCopy.writable : mcpCopy.read : mcpCopy.off : mcpCopy.checking}</span>
					<button type="button" className="rounded-md border px-3 py-1 text-xs disabled:opacity-50" disabled={mcpBusy} onClick={refreshMcpStatus}>{mcpCopy.refresh}</button>
				</div>
				{mcpStatus?.running && mcpStatus.helperPath && mcpStatus.connectionFile && <div className="space-y-1 px-1 pb-2 text-xs">
					<p>{mcpCopy.connect}</p>
					<code className="block select-text break-all rounded-md bg-bg-muted p-2">{JSON.stringify({ command: "node", args: [mcpStatus.helperPath, mcpStatus.connectionFile] })}</code>
					<p className="text-muted-foreground">{mcpCopy.connection}</p>
				</div>}
			</SettingsSection>

			<SettingsSection title={t("localModels.optInTitle")} description={t("localModels.optInDescription")}>
				<SettingSwitchRow title={t("localModels.optInLabel")} description={t("localModels.optInHint")} checked={localModels.state?.config.enabled ?? false} disabled={localModels.state === null || localModels.loading || localModels.operation !== null} onChange={(enabled) => void localModels.setEnabled(enabled)} />
				{localModels.error && <p role="alert" className="px-4 pb-2 text-xs text-destructive">{localModels.error}</p>}
				{localModels.refreshError && <p role="alert" className="px-4 pb-2 text-xs text-destructive">{t("localModels.refreshErrorPrefix", { message: localModels.refreshError })}</p>}
				{localModels.notice && <p role="status" className="px-4 pb-2 text-xs text-muted-foreground">{localModels.notice}</p>}
			</SettingsSection>

			{/* 会话 */}
			<SettingsSection title={t("settings.sectionSession")}>
				<SettingRow
					anchor="common-session-tab-open-mode"
					title={
						<>
							<span>{t("settings.sessionTabOpenMode")}</span>
							<DirtyMarker dirty={isDirty("sessionTabOpenMode")} label={t("settings.sessionTabOpenMode")} />
						</>
					}
					alignEnd={false}
				>
					<Select value={draft.sessionTabOpenMode} onValueChange={(value) => updateDraft({ sessionTabOpenMode: value as AppSettings["sessionTabOpenMode"] })}>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="preview">{t("settings.sessionTabOpenModePreview")}</SelectItem>
							<SelectItem value="permanent">{t("settings.sessionTabOpenModePermanent")}</SelectItem>
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingSwitchRow anchor="common-auto-session-title" title={t("settings.autoSessionTitle")} description={t("settings.autoSessionTitleDesc")} checked={draft.autoSessionTitle ?? false} dirty={isDirty("autoSessionTitle")} onChange={(checked) => updateDraft({ autoSessionTitle: checked })} />
				<SettingRow
					anchor="common-send-shortcut"
					title={
						<>
							<span>{t("settings.inputShortcut")}</span>
							<DirtyMarker dirty={isDirty("sendShortcut")} label={t("settings.inputShortcut")} />
						</>
					}
					alignEnd={false}
				>
					<Select value={draft.sendShortcut} onValueChange={(value) => updateDraft({ sendShortcut: value as AppSettings["sendShortcut"] })}>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{sendShortcutOptions.map((option) => (
								<SelectItem key={option.value} value={option.value} disabled={option.disabled}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
				{/* 忙碌时投递行为：Agent 回复期间发送消息的默认语义（pi/dsh 统一）。 */}
				<SettingRow
					title={
						<>
							<span>{t("settings.busySendDelivery")}</span>
							<DirtyMarker dirty={isDirty("busySendDelivery")} label={t("settings.busySendDelivery")} />
						</>
					}
					description={t("settings.busySendDeliveryDesc")}
					alignEnd={false}
				>
					<Select value={draft.busySendDelivery} onValueChange={(value) => updateDraft({ busySendDelivery: value as AppSettings["busySendDelivery"] })}>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{busySendDeliveryOptions.map((option) => (
								<SelectItem key={option.value} value={option.value}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingRow
					title={
						<>
							<span>{t("settings.linkOpenMode")}</span>
							<DirtyMarker dirty={isDirty("linkOpenMode")} label={t("settings.linkOpenMode")} />
						</>
					}
					alignEnd={false}
				>
					<Select value={draft.linkOpenMode} onValueChange={(value) => updateDraft({ linkOpenMode: value as AppSettings["linkOpenMode"] })}>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{linkOpenModeOptions.map((option) => (
								<SelectItem key={option.value} value={option.value} disabled={option.disabled}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingRow
					title={
						<>
							<span>{t("settings.workspaceContentOpenMode")}</span>
							<DirtyMarker dirty={isDirty("workspaceContentOpenMode")} label={t("settings.workspaceContentOpenMode")} />
						</>
					}
					description={t("settings.workspaceContentOpenModeDesc")}
					alignEnd={false}
				>
					<Select
						value={draft.workspaceContentOpenMode ?? "split"}
						onValueChange={(value) =>
							updateDraft({
								workspaceContentOpenMode: value as AppSettings["workspaceContentOpenMode"],
							})
						}
					>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{workspaceContentOpenModeOptions.map((option) => (
								<SelectItem key={option.value} value={option.value}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
				{/* 流式对话设置：中间过程与本轮修改文件的默认展示行为。 */}
				<SettingSwitchRow anchor="common-image-numbering" title={t("settings.imageNumbering")} description={t("settings.imageNumberingDesc")} checked={draft.composerImageNumbering ?? false} dirty={isDirty("composerImageNumbering")} onChange={(checked) => updateDraft({ composerImageNumbering: checked })} />
				<SettingSwitchRow anchor="common-image-references" title={t("settings.imageReferences")} description={t("settings.imageReferencesDesc")} checked={draft.composerImageReferences ?? false} dirty={isDirty("composerImageReferences")} onChange={(checked) => updateDraft({ composerImageReferences: checked })} />
				<SettingSwitchRow anchor="common-expand-interim-during-stream" title={t("settings.expandInterimDuringStream")} description={t("settings.expandInterimDuringStreamDesc")} checked={draft.expandInterimDuringStream} onChange={(checked) => updateDraft({ expandInterimDuringStream: checked })} />
				<SettingSwitchRow anchor="common-collapse-prev-runs" title={t("settings.collapsePrevRunsOnNewTurn")} description={t("settings.collapsePrevRunsOnNewTurnDesc")} checked={draft.collapsePrevRunsOnNewTurn} onChange={(checked) => updateDraft({ collapsePrevRunsOnNewTurn: checked })} />
			</SettingsSection>

			{/* 快捷消息：数据在 userData/quick-messages.json，本区自持编辑状态并即时落盘（不参与全局草案/取消）。 */}
			<SettingsSection title={t("settings.quickMessagesSection")} description={t("settings.quickMessagesSectionDesc")}>
				<QuickMessagesSetting />
			</SettingsSection>

			{/* 闲置 Agent 内存优化：自动释放长时间闲置的 agent 进程，降低多会话内存占用 */}
			<SettingsSection title={t("settings.idleAgentSection")} description={t("settings.idleAgentSectionDesc")}>
				<SettingSwitchRow anchor="common-idle-agent-auto-release" title={t("settings.idleAgentAutoRelease")} description={t("settings.idleAgentAutoReleaseDesc")} checked={draft.idleAgentAutoRelease ?? true} dirty={isDirty("idleAgentAutoRelease")} onChange={(checked) => updateDraft({ idleAgentAutoRelease: checked })} />
				<SettingRow
					anchor="common-idle-agent-keep-count"
					title={
						<span className="inline-flex items-center gap-1.5">
							<DirtyMarker dirty={isDirty("idleAgentKeepCount")} label={t("settings.idleAgentKeepCount")} />
							{t("settings.idleAgentKeepCount")}
						</span>
					}
					description={t("settings.idleAgentKeepCountDesc")}
				>
					<div className="flex items-center gap-2">
						<Input
							type="number"
							min={1}
							max={20}
							step={1}
							className="w-24"
							value={String(draft.idleAgentKeepCount ?? 5)}
							onChange={(event) => {
								const n = parseInt(event.target.value, 10);
								updateDraft({ idleAgentKeepCount: Number.isFinite(n) ? n : 5 });
							}}
							aria-label={t("settings.idleAgentKeepCount")}
						/>
						<span className="shrink-0 text-sm text-muted-foreground tabular-nums">{t("settings.idleAgentCountUnit")}</span>
					</div>
				</SettingRow>
				<SettingRow
					anchor="common-idle-agent-timeout"
					title={
						<span className="inline-flex items-center gap-1.5">
							<DirtyMarker dirty={isDirty("idleAgentTimeoutMin")} label={t("settings.idleAgentTimeoutMin")} />
							{t("settings.idleAgentTimeoutMin")}
						</span>
					}
					description={t("settings.idleAgentTimeoutMinDesc")}
				>
					<div className="flex items-center gap-2">
						<Input
							type="number"
							min={1}
							max={1440}
							step={5}
							className="w-24"
							value={String(draft.idleAgentTimeoutMin ?? 60)}
							onChange={(event) => {
								const n = parseInt(event.target.value, 10);
								updateDraft({ idleAgentTimeoutMin: Number.isFinite(n) ? n : 60 });
							}}
							aria-label={t("settings.idleAgentTimeoutMin")}
						/>
						<span className="shrink-0 text-sm text-muted-foreground tabular-nums">{t("settings.idleAgentTimeoutUnit")}</span>
					</div>
				</SettingRow>
			</SettingsSection>

			{/* 文件资源管理器集成：注册「用 PiDeck 打开」右键菜单（目录与空白处），
          HKCU 写入即时生效；非 Windows 平台开关置灰并提示。 */}
			<SettingsSection title={t("settings.shellContextMenuSection")} description={t("settings.shellContextMenuSectionDesc")}>
				<SettingSwitchRow anchor="common-shell-context-menu" title={t("settings.shellContextMenu")} description={t("settings.shellContextMenuDesc")} checked={shellMenuState?.registered ?? false} disabled={!shellMenuState?.supported || shellMenuBusy} onChange={toggleShellMenu} />
				<QuickTaskMenuSetting />
				{!shellMenuState?.supported && <p className="px-4 pb-2 text-xs text-destructive">{t("settings.shellContextMenuUnsupported")}</p>}
				{shellMenuError && <p className="px-4 pb-2 text-xs text-destructive">{shellMenuError}</p>}
			</SettingsSection>

			{/* 窗口 */}
			<SettingsSection title={t("settings.sectionWindow")}>
				<SettingRow
					title={
						<>
							<span>{t("settings.startupWindowMode")}</span>
							<DirtyMarker dirty={isDirty("startupWindowMode")} label={t("settings.startupWindowMode")} />
						</>
					}
					description={t("settings.startupWindowModeDesc")}
					alignEnd={false}
				>
					<Select
						value={draft.startupWindowMode}
						onValueChange={(value) =>
							updateDraft({
								startupWindowMode: value as AppSettings["startupWindowMode"],
							})
						}
					>
						<SelectTrigger className="w-full">
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							{startupWindowModeOptions.map((option) => (
								<SelectItem key={option.value} value={option.value} disabled={option.disabled}>
									{option.label}
								</SelectItem>
							))}
						</SelectContent>
					</Select>
				</SettingRow>
				<SettingSwitchRow anchor="common-close-to-tray" title={t("settings.closeToTray")} checked={draft.closeToTray} onChange={(checked) => updateDraft({ closeToTray: checked })} />
				<SettingSwitchRow anchor="common-single-instance" title={t("settings.singleInstance")} description={t("settings.singleInstanceDesc")} checked={draft.singleInstance} onChange={(checked) => updateDraft({ singleInstance: checked })} />
			</SettingsSection>
		</>
	);
});
