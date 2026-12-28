import { requireSessionCommand, toSessionRuntimeTarget } from "../../utils/sessionCommands";
import { computerCapabilityMcpProjectId } from "../../../../shared/computerCapabilities";
import { forwardRef, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { ComposerBottomBar, ComputerUseControl, ImagePreviewModal, PromptSuggestions } from "./ComposerParts";
import { TipTapComposer } from "./composer";
import { SessionReferenceModal } from "../app/SessionReferenceModal";
import { t } from "../../i18n";
import { useSessionComposerController } from "../../hooks/useSessionComposerController";
import { ComposerAttachmentBar, ComposerSendControls, SessionDeliveryNotice } from "./ComposerPanels";
import { ComposerPickerHost } from "./ComposerPickerHost";
import { SecurityControl } from "./SecurityControl";
import { QuickMessageMenu } from "./QuickMessageMenu";
import { modelPendingByIdAtom } from "../../atoms/composer-atoms";
import { openSettingsAtom } from "../../atoms/app-ui-atoms";
import { ComposerRuntimeIntegrations } from "./ComposerRuntimeIntegrations";
import { useSessionPaneServices } from "./SessionPaneServices";
import { desktopApi } from "../../desktopApi";
import { COMPOSER_TEXT_MAX_HEIGHT } from "../../rendererUtils";
import { chatContentWidthStyle } from "./chatContentWidth";
import { ComposerStatsLine } from "./ComposerStatsLine";
import { ComposerWidgetLayoutProvider, type ComposerWidgetCollapsedByKey, useComposerWidgetLayoutValue } from "./ComposerWidgetLayout";
import type { GitBranchInfo } from "../../../../shared/types";
import type { EnqueuePromptSnapshot } from "../../hooks/useSessionSend";
import { VoiceRecordingStrip, VoiceTranscriptionControls, VoiceTranscriptionSetupGuide } from "./VoiceTranscriptionControls";
import { forwardUnhandledComposerDrag } from "../../utils/composerDrop";
import { MoaConfigDialog } from "./MoaConfigDialog";
import { BossHandoffDialog } from "./BossHandoffDialog";
import { BossStatusStrip } from "./BossStatusStrip";
import { projectByIdAtomFamily } from "../../atoms";
import { useComposerMoa } from "../../hooks/useComposerMoa";
import { useSessionBoss } from "../../hooks/useSessionBoss";
import { moaCopy as mc } from "../../i18n/moaCopy";
import { Button } from "../ui-shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";
import { MoaConversationPanel } from "./MoaConversationPanel";

export type ComposerAreaProps = {
	sessionId: string;
	/** A new Catalog draft is being created; this welcome editor will be replaced. */
	creatingSession?: boolean;
	gitInfo?: GitBranchInfo;
	/** 底栏分支下拉的切换回调（owner 为 App 级 switchBranch，保持 Git 面板同步） */
	onSwitchBranch?: (branch: string) => void;
	/** 输入框上方独立卡（todo / goal）；放在 widgets 槽位。 */
	widgets?: ReactNode;
	/** 排队消息独立卡（与 todo/goal 同列同宽，不贴输入框、不右浮）。 */
	queuePanel?: ReactNode;
	enqueue?: (sessionId: string, snapshot: EnqueuePromptSnapshot) => boolean;
	ensureSessionId?: (sessionId: string) => Promise<string>;
	/** 当前会话中用户发起的轮次，用于 pi 统计栏；DSH 自带 sessionStats 时不重复显示。 */
	turnCount?: number;
	/** 引导页虚拟会话没有 SessionRecord，用它兑底确定文件树/模型目录所属项目。 */
	bootstrapProjectId?: string;
	/** 由 SessionStartSurface 启用模型/语音设置引导，而不影响普通会话 composer。 */
	showSetupGuidance?: boolean;
};

/** footer 同时带标准 CSS 与自定义封顶变量；交叉类型避免 `as` 强转。 */
function composerFooterStyle(): CSSProperties & {
	"--composer-text-max-height": string;
} {
	return {
		...chatContentWidthStyle,
		"--composer-text-max-height": `${COMPOSER_TEXT_MAX_HEIGHT}px`,
	};
}

type ComposerExtrasProps = {
	widgets: ReactNode;
	queuePanel?: ReactNode;
	deliveryNotice: ReactNode;
	attachmentBar: ReactNode;
	composerBox: ReactNode;
	/** 输入卡正下方 StatsLine；与输入卡同一列，不吃剩余高度。 */
	statsLine?: ReactNode;
};

/**
 * 输入栏固有高度：独立卡按内容撑开，列被 max-height 卡住时才内部滚动。
 * 折叠状态放在这里，是为了一次重渲染就让 footer 跟着内容变高/变矮。
 */
function ComposerMeasuredExtras(props: ComposerExtrasProps) {
	const [collapsedByWidgetKey, setCollapsedByWidgetKey] = useState<ComposerWidgetCollapsedByKey>({});
	const widgetLayoutValue = useComposerWidgetLayoutValue(collapsedByWidgetKey, setCollapsedByWidgetKey);
	const hasAttachmentBar = props.attachmentBar != null;

	return (
		<ComposerWidgetLayoutProvider value={widgetLayoutValue}>
			<>
				{/* 卡片列不预留 scrollbar 槽位：这层是「窗口不够高时兜底滚动」的容器，
				    卡片宽度必须与下方输入框/消息列同宽（100% 同源，见 chatContentWidth）。
				    曾加过 [scrollbar-gutter:stable] 试图治待办条滚动条闪烁，但真正闪的是
				    待办条自己的 ul（旋转图标 AABB 撑高 scrollHeight，见 SessionTodoStrip
				    ProgressGlyph 注释），gutter 治不了，还会把卡片压窄 10px。 */}
				<div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto overscroll-contain pb-px empty:hidden">
					{props.widgets}
					{props.queuePanel}
					{props.deliveryNotice}
				</div>
				{hasAttachmentBar ? <div className="shrink-0">{props.attachmentBar}</div> : null}
				<div className="flex w-full min-w-0 shrink-0 flex-col">
					{props.composerBox}
					{props.statsLine}
				</div>
			</>
		</ComposerWidgetLayoutProvider>
	);
}

export const ComposerArea = forwardRef<HTMLElement, ComposerAreaProps>(function ComposerArea(props, footerRef) {
	const modelButtonRef = useRef<HTMLButtonElement>(null);
	const thinkingButtonRef = useRef<HTMLButtonElement>(null);
	const openSettings = useSetAtom(openSettingsAtom);
	const [computerUseEnabled, setComputerUseEnabled] = useState(false);
	const [moaConfigOpen, setMoaConfigOpen] = useState(false);
	const [bossDialogSession, setBossDialogSession] = useState<string>();
	const boss = useSessionBoss(props.sessionId);
	const moa = useComposerMoa(props.sessionId);
	const [authorizeMoaModels, setAuthorizeMoaModels] = useState(false);
	useEffect(() => setAuthorizeMoaModels(false), [moa.objective]);
	const composer = useSessionComposerController({
		sessionId: props.sessionId,
		creatingSession: props.creatingSession,
		enqueue: props.enqueue,
		ensureSessionId: props.ensureSessionId,
		// 引导页虚拟会话（GUIDE_BOOTSTRAP_SESSION_ID）无 record：用选中项目加载
		// @ 引用文件树；真实会话忽略该字段（record.projectId 优先）。
		bootstrapProjectId: props.bootstrapProjectId,
		computerUseEnabled,
		onComputerUseConsumed: () => {},
		confirmMessage: moa.confirmMessage,
		// 预览 Tab 里发消息 → 自动晋升常驻（由 App 装配的 SessionPaneServices 提供）
		onPromoteSession: useSessionPaneServices().promoteSessionToPermanent,
		onCreateSession: useSessionPaneServices().runCreateSessionDraft,
		// 输入框 `/login`：桌面接管后打开登录供应商弹框（pi 的登录只在它的 CLI 层）
		onProviderLogin: useSessionPaneServices().openProviderLogin,
	});
	const composerDisabled = composer.isStarting || props.creatingSession === true;
	const showBoss = composer.backend === "pi" && composer.mode !== "imagegen";
	const openBoss = () => setBossDialogSession(props.sessionId);
	const bossCancel = boss.cancel;
	const cancelBoss = bossCancel ? () => composer.delivery.sendBossControl(bossCancel.command, bossCancel.expectedRuntime) : undefined;

	const modelPendingMap = useAtomValue(modelPendingByIdAtom);
	const composerProject = useAtomValue(projectByIdAtomFamily(composer.record?.projectId ?? props.bootstrapProjectId ?? ""));

	const prewarmStartedForSessionRef = useRef<string | undefined>(undefined);
	useEffect(() => {
		if (!props.sessionId || !window.piDesktop) return;
		if (!composer.draft.trim() && composer.attachments.length === 0 && composer.pasteFiles.files.length === 0) return;
		if (prewarmStartedForSessionRef.current === props.sessionId) return;
		prewarmStartedForSessionRef.current = props.sessionId;

		// 输入是比“打开会话”更可靠的发送意图信号；只在首次输入后预热一次，
		// 避免用户仅浏览历史时创建进程，也避免每个按键重复触发 IPC。
		void desktopApi.sessions.activateRuntime(props.sessionId).catch(() => undefined);
	}, [composer.attachments.length, composer.draft, composer.pasteFiles.files.length, props.sessionId]);

	return (
		<ComposerRuntimeIntegrations sessionId={props.sessionId}>
			{({ feishuIndicator }) => (
				<>
					{/* 固有高度：内容撑开 footer；父列 max-height 卡住时独立卡内部滚动，
              输入卡 shrink-0 始终完整可见。 */}
					<footer
						ref={footerRef}
						onDrop={(event) => forwardUnhandledComposerDrag(event, composer.editor.onDrop)}
						onDragOver={(event) => forwardUnhandledComposerDrag(event, composer.editor.onDragOver)}
						className="composer flex max-h-full min-h-0 min-w-0 flex-col gap-2 overflow-hidden bg-transparent px-0 pb-2"
						style={composerFooterStyle()}
						data-session-id={props.sessionId}
					>
						<ComposerMeasuredExtras
							widgets={
								<>
									{props.widgets}
									{showBoss && <BossStatusStrip snapshot={boss.snapshot} onOpen={openBoss} onCancel={cancelBoss} />}
									<MoaConversationPanel key={props.sessionId} sessionId={props.sessionId} />
								</>
							}
							queuePanel={props.queuePanel}
							deliveryNotice={<SessionDeliveryNotice status={composer.sendState.status} message={composer.sendState.unknownSnapshot?.message} images={composer.sendState.unknownSnapshot?.images} error={composer.sendState.error} onAcknowledge={composer.delivery.acknowledgeUnknown} />}
							attachmentBar={
								composer.attachments.length > 0 || composer.pasteFiles.files.length > 0 || composer.fileReferences.items.length > 0 ? (
									<ComposerAttachmentBar
										editorRef={composer.editor.ref}
										images={composer.attachments}
										imageNumbers={composer.images.numbers}
										onReplace={composer.images.replace}
										onPreview={composer.images.preview}
										onRemove={composer.images.remove}
										onClear={composer.images.clear}
										pasteFiles={composer.pasteFiles.files}
										onRemovePasteFile={composer.pasteFiles.remove}
										onClearPasteFiles={composer.pasteFiles.clear}
										fileReferences={composer.fileReferences.items}
										onRemoveFileReference={composer.fileReferences.remove}
										onReplaceFileReference={composer.fileReferences.replace}
										onClearFileReferences={composer.fileReferences.clear}
									/>
								) : null
							}
							statsLine={<ComposerStatsLine state={composer.runtime?.state} turnCount={props.turnCount} />}
							composerBox={
								<div
									onDrop={(event) => forwardUnhandledComposerDrag(event, composer.editor.onDrop)}
									onDragOver={(event) => forwardUnhandledComposerDrag(event, composer.editor.onDragOver)}
									// overflow-visible：保留命令面板/建议浮层；面板 minSize 已保证底栏不被裁切
									className={[
										"composer-box relative flex w-full min-w-0 shrink-0 flex-col overflow-visible rounded-[20px] border border-border bg-card text-card-foreground shadow-[var(--shadow-composer-lifted)] transition-[border-color,box-shadow,background-color]",
										composer.bangMode === "bang-bang" ? "shell-silent-mode" : composer.bangMode === "bang" ? "shell-mode" : composer.mode === "plan" ? "plan-mode" : composer.mode === "goal" ? "goal-mode" : "",
									]
										.filter(Boolean)
										.join(" ")}
								>
									{/* 扩展 widget（Todo/Plan）由统一会话组件卡展示。 */}
									{composer.record?.backend !== "dsh" && (
										<div className="flex items-center gap-3 border-b px-3 py-2 text-xs" data-testid="moa-composer-control">
											<label className="flex items-center gap-2"><input type="checkbox" checked={moa.preparation?.enabled ?? false} disabled={composerDisabled} onChange={(event) => moa.preparation ? moa.setEnabled(event.target.checked) : setMoaConfigOpen(true)} />{mc("enable")}</label>
											<Button variant="ghost" size="sm" className="h-6 px-2 text-xs" disabled={composerDisabled} onClick={() => setMoaConfigOpen(true)}>{mc("configure")}</Button>
											{moa.preparation?.enabled && <span className="truncate text-muted-foreground">{mc("prepared")}</span>}
										</div>
									)}
									<TipTapComposer
										ref={composer.editor.ref}
										value={composer.draft}
										className={composer.bangMode === "bang-bang" ? "bang-bang" : composer.bangMode === "bang" ? "bang" : ""}
										disabled={composerDisabled}
										validCommandNames={composer.editor.validCommandNames}
										validFilePaths={composer.editor.validFilePaths}
										validSessionRefs={composer.editor.validSessionRefs}
										validQuotes={composer.editor.validQuotes}
										validImageReferences={composer.editor.validImageReferences}
										caretRef={composer.editor.caretRef}
										placeholder={
											composer.isStarting
												? t("app.agentStartingPlaceholder")
												: composer.bangMode === "bang-bang"
													? t("app.composerSilentPlaceholder")
													: composer.bangMode === "bang"
														? t("app.composerShellPlaceholder")
														: composer.mode === "plan"
															? t("app.composerPlanPlaceholder")
															: composer.mode === "goal"
																? t("app.composerGoalPlaceholder")
																: t("app.composerEnterPlaceholder")
										}
										onFocus={composer.editor.onFocus}
										onChange={composer.editor.onChange}
										onCursorChange={composer.editor.onCursorChange}
										onKeyDown={composer.editor.onKeyDown}
										onPaste={composer.editor.onPaste}
										onPasteClipboard={composer.editor.onPasteClipboard}
										onDrop={composer.editor.onDrop}
										onDragOver={composer.editor.onDragOver}
										onBlur={composer.editor.onBlur}
										onChipClick={composer.editor.onChipClick}
									/>
									{composer.suggestions.open && !composer.isStarting ? (
										<PromptSuggestions
											prompt={composer.draft}
											items={composer.suggestions.items}
											selectedIndex={composer.suggestions.selectedIndex}
											anchorStyle={composer.suggestions.anchorStyle}
											onSelectedIndexChange={composer.suggestions.setSelectedIndex}
											onClose={composer.suggestions.close}
											onPick={composer.suggestions.pick}
										/>
									) : null}
									{/* 运行中只锁「会话启动瞬间」（isStarting）：「+」菜单（附件/技能/提示词/模式）
									    与模式退出×都是改草稿或下一轮生效的配置，busy 时开放；
									    分支切换会动工作区文件，用 branchDisabled 单独保留 busy 锁。 */}
									{composer.voice.state !== "idle" ? (
										<VoiceRecordingStrip state={composer.voice.state} waveform={composer.voice.waveform} onStop={composer.voice.stop} onCancel={composer.voice.cancel} />
									) : (
										<ComposerBottomBar
											sessionId={props.sessionId}
											state={composer.runtime?.state}
											disabled={composerDisabled}
											branchDisabled={composer.isBusy || composerDisabled}
											thinkingDisabled={composerDisabled}
											modelDisabled={composerDisabled}
											modelPending={modelPendingMap[props.sessionId]}
											composerAgentMode={composer.mode}
											gitInfo={props.gitInfo}
											onSwitchBranch={props.onSwitchBranch}
											record={composer.record}
											defaultModel={composer.dshDefaultModel ?? composer.bootstrapDefaultModel}
											defaultThinkingLevel={composer.dshDefaultThinkingLevel ?? composer.bootstrapDefaultThinkingLevel}
											backend={composer.backend}
											showSetupGuidance={props.showSetupGuidance}
											onChangeBackend={composer.changeBackend}
											feishuIndicator={feishuIndicator}
											securityControl={
												/* C20：后端安全控制位统一入口（pi 安全等级 / DSH 权限预设） */
												<SecurityControl sessionId={props.sessionId} backend={composer.backend} disabled={composerDisabled} showLabel={props.showSetupGuidance} />
											}
											computerUseControl={
												composer.backend !== "dsh" && composer.backend !== "imagegen" ? (
													<ComputerUseControl
														enabled={computerUseEnabled}
														onChange={setComputerUseEnabled}
														disabled={composerDisabled}
														busy={composer.isBusy}
														projectId={computerCapabilityMcpProjectId(composer.record?.projectId ?? props.bootstrapProjectId, composerProject?.kind)}
														onRestart={async () => {
															const target = toSessionRuntimeTarget(props.sessionId, composer.runtime);
															if (target) requireSessionCommand(await desktopApi.sessions.restartRuntime(target));
														}}
														snapshotRunning={composer.delivery.snapshot.running}
														snapshotCancelling={composer.delivery.snapshot.cancelling}
														onSnapshot={composer.delivery.snapshot.run}
													/>
												) : undefined
											}
											quickMessagesControl={(modelId) =>
												/* 快捷消息：点条目插入草稿，条目右侧按钮直发（正文不进草稿，见 useSessionSend 的 overrideText 契约）；
											   sessionId 供全局快捷键（Ctrl/Cmd+Shift+M）按聚焦栏去重时使用。 */
												<QuickMessageMenu key={props.sessionId} modelId={modelId} draft={composer.draft} onAssist={composer.pickers.applyPromptAssist} sessionId={props.sessionId} disabled={composerDisabled} sendDisabled={!composer.delivery.canSendQuickMessage} onInsert={composer.pickers.insertQuickMessage} onSend={composer.delivery.sendQuickMessage} />
											}
											modelButtonRef={modelButtonRef}
											thinkingButtonRef={thinkingButtonRef}
											onPickModel={() => {
												if (composer.picker === "model") composer.pickers.close();
												else composer.pickers.open("model");
											}}
											onPickThinking={() => (composer.picker === "thinking" ? composer.pickers.close() : composer.pickers.open("thinking"))}
											onPickPromptTemplate={() => composer.pickers.open("template")}
											onPickSkill={() => composer.pickers.open("skill")}
											onInsertTaskCommand={(command) => {
												if (command === "moa" || command === "moa-config") setMoaConfigOpen(true);
												else if (command === "boss") openBoss();
												else composer.editor.insertTaskCommand(command);
											}}
											onOpenExtensions={() => openSettings({ pane: "config", tab: "common", configSection: "extensions", backendPane: "pi" })}
											onCompact={composer.delivery.compact}
											onChangeMode={composer.pickers.setMode}
											imageGenLocked={composer.delivery.imageGenModeLocked}
											onCancelPlan={() => composer.pickers.setMode("normal")}
											onAttachFile={composer.editor.attachFile}
											imageGenOptions={
												composer.mode === "imagegen"
													? {
															config: composer.delivery.imageGenConfig,
															providerId: composer.delivery.imageGenProviderId,
															modelId: composer.delivery.imageGenModelId,
															size: composer.delivery.imageGenSize,
															outputFormat: composer.delivery.imageGenOutputFormat,
															watermark: composer.delivery.imageGenWatermark,
															onInsertPrompt: composer.editor.insertPlainText,
															onSelectionChange: composer.delivery.setImageGenSelection,
															onSizeChange: composer.delivery.setImageGenSize,
															onOutputFormatChange: composer.delivery.setImageGenOutputFormat,
															onWatermarkChange: composer.delivery.setImageGenWatermark,
														}
													: undefined
											}
											voiceControls={
												// 未配置必需参数（baseUrl+model+apiKey）时整个录音入口隐藏
												composer.voice.configured ? (
													<VoiceTranscriptionControls state={composer.voice.state} disabled={composerDisabled} onStart={() => void composer.voice.start()} onStop={composer.voice.stop} onCancel={composer.voice.cancel} />
												) : props.showSetupGuidance ? (
													<VoiceTranscriptionSetupGuide onConfigure={() => openSettings({ tab: "common" })} />
												) : undefined
											}
											sendControls={
												<ComposerSendControls
													isAgentBusy={composer.isBusy}
													hasBackgroundTask={composer.delivery.snapshot.running}
													isAgentStarting={composer.isStarting}
													hasContent={composer.hasContent}
													canSend={composer.delivery.canSend}
													isGeneratingImage={composer.delivery.generatingImage}
													onSend={composer.delivery.send}
													onStop={composer.delivery.abort}
												/>
											}
										/>
									)}
								</div>
							}
						/>
					</footer>
					<ComposerPickerHost
						key={props.sessionId}
						anchor={composer.picker === "thinking" ? thinkingButtonRef.current : modelButtonRef.current}
						sessionId={props.sessionId}
						picker={composer.picker}
						templates={composer.templates}
						onClose={() => composer.pickers.close(composer.picker)}
						onInsertTemplate={composer.pickers.insertTemplate}
						onInsertTemplateContent={composer.pickers.insertTemplateContent}
						onInsertSkill={composer.pickers.insertSkillInvocation}
						onInsertSkillContent={composer.pickers.insertSkillContent}
						defaultModel={composer.dshDefaultModel ?? composer.bootstrapDefaultModel}
						defaultThinkingLevel={composer.dshDefaultThinkingLevel ?? composer.bootstrapDefaultThinkingLevel}
					/>
					{moaConfigOpen && <MoaConfigDialog key={props.sessionId} sessionId={props.sessionId} projectPath={composerProject?.path} initialPreferences={moa.preparation?.preferences} initialImplement={moa.preparation?.implement} onClose={() => setMoaConfigOpen(false)} onPrepare={(preferences, implement) => { moa.prepare(preferences, implement); setMoaConfigOpen(false); }} />}
					{showBoss && bossDialogSession === props.sessionId && (
						<BossHandoffDialog key={boss.scope} snapshot={boss.snapshot} canSend={composer.delivery.canSendQuickMessage} onCancel={cancelBoss} onCommand={composer.delivery.sendQuickMessage} onPrepare={composer.editor.insertTaskCommand} onClose={() => setBossDialogSession(undefined)} />
					)}
					{moa.objective !== undefined && <Dialog open onOpenChange={(open) => { if (!open) moa.choose(false); }}>
						<DialogContent data-testid="moa-send-confirmation">
							<DialogHeader><DialogTitle>{mc("confirmTitle")}</DialogTitle><DialogDescription>{mc("confirmDescription")}</DialogDescription></DialogHeader>
							<p className="max-h-36 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-sm">{moa.objective}</p>
							<label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={authorizeMoaModels} onChange={(event) => setAuthorizeMoaModels(event.target.checked)} /><span>{mc("authorizeSelectedModels")}<small className="mt-1 block text-muted-foreground">{mc("modelPermissionDescription")}</small></span></label>
							<DialogFooter><Button variant="outline" onClick={() => moa.choose(false)}>{mc("useSingle")}</Button><Button onClick={() => moa.choose(true, authorizeMoaModels)}>{mc("useMoa")}</Button></DialogFooter>
						</DialogContent>
					</Dialog>}
					{composer.previewImage ? <ImagePreviewModal image={composer.previewImage} onClose={composer.modals.closePreview} /> : null}
					{composer.sessionReference ? (
						<SessionReferenceModal
							session={composer.sessionReference}
							initialSelected={composer.sessionReferenceSelection ? new Set(composer.sessionReferenceSelection.selectedIndices) : undefined}
							onClose={composer.modals.closeSessionReference}
							onConfirm={(result, selectedIndices) => {
								composer.modals.confirmSessionReference(result.sessionName, result.messages, selectedIndices);
							}}
							loadMessages={(sessionId) => desktopApi.sessions.readReferenceMessages(sessionId)}
						/>
					) : null}
				</>
			)}
		</ComposerRuntimeIntegrations>
	);
});
