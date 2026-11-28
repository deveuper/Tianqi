import { useAtomValue } from "jotai";
import { useCallback, useRef, useState } from "react";
import { CheckCircle2, Pause, Play, Square, Target, Trash2 } from "lucide-react";
import { sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../../atoms";
import { parsePiGoalWidget } from "../../composerBehavior";
import { desktopApi } from "../../desktopApi";
import { resolveGoalControlCommand } from "../../../../shared/goalCommands";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { ConfirmDialog } from "../ui-shadcn/ConfirmDialog";
import { ComposerWidgetFrame } from "./ComposerWidgetLayout";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";
import { isCoherentComposerRuntimeUi, type RuntimeHandle } from "./ComposerRuntimeIntegrations";

/**
 * 任务标题下方的 goal 常驻条（移植自 dsh-web GoalBar）。
 *
 * 形态：独立 36px 卡（图标 + 阶段 + 截断目标 + 轮次 + 操作）。
 * 数据优先 DSH runtime.state.goal；pi 走内置扩展 widget `pi-deck-goal`。
 * 无目标时不渲染；结束与完成后保留目标。创建入口是模式选择器 / `/goal` / DSH 工具面板。
 */
export function SessionGoalStrip(props: { sessionId: string; compact?: boolean }) {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(props.sessionId));
	const runtimeUi = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(props.sessionId));
	const agentId = runtime?.agentId;
	const isDsh = runtime?.backend === "dsh";
	const runtimeHandle: RuntimeHandle | undefined = runtime?.agentId ? { agentId: runtime.agentId, runtimeGeneration: runtime.runtimeGeneration } : undefined;
	const coherent = isCoherentComposerRuntimeUi(runtimeHandle, runtimeUi) ? runtimeUi : undefined;
	const piGoal = parsePiGoalWidget(coherent?.widgets?.["pi-deck-goal"]);
	const goal =
		runtime?.state?.goal ??
		(piGoal
			? {
					phase: piGoal.phase,
					objective: piGoal.objective,
					roundsStarted: piGoal.roundsStarted,
					maxGoalRounds: piGoal.maxGoalRounds,
				}
			: undefined);
	const [busy, setBusy] = useState(false);
	const [confirmClear, setConfirmClear] = useState(false);
	const [confirmStop, setConfirmStop] = useState(false);
	const pendingRef = useRef(false);

	const runAction = useCallback(
		async (action: "pause" | "resume" | "clear" | "stop") => {
			if (pendingRef.current) return;
			pendingRef.current = true;
			setBusy(true);
			try {
				if (isDsh) {
					if (!agentId || action === "stop") return;
					await desktopApi.sessions.runDshGoalAction(agentId, action);
				} else {
					const activated = await desktopApi.sessions.activateRuntime(props.sessionId);
					if (!activated.ok) throw new Error(t("sessionCommand.runtimeUnavailable"));
					const target = activated.value;
					const registered = await desktopApi.sessions.listRuntimeCommands(target);
					if (!registered.ok) throw new Error(t("sessionCommand.runtimeUnavailable"));
					const command = resolveGoalControlCommand(registered.value.value, action, Boolean(piGoal));
					if (!command) throw new Error(t("sessionGoal.controlUnavailable"));
					const sending = desktopApi.sessions.sendPrompt({
						sessionId: props.sessionId,
						requestId: crypto.randomUUID(),
						message: command.message,
						requiredExtensionCommand: command.commandName,
					});
					// Legacy /goal pause waits for ctx.abort() to settle. Send the
					// cancellation independently so a blocked command cannot hide Stop.
					const [result, aborted] = await Promise.all([sending, action === "pause" || action === "stop" ? desktopApi.sessions.abortRuntime(target) : Promise.resolve(undefined)]);
					if (!result.accepted) {
						showNotice(result.error ?? t("dshGoal.switchFailed"), 4000);
					} else if (aborted && !aborted.ok) {
						throw new Error(t("sessionCommand.runtimeUnavailable"));
					}
				}
			} catch (error) {
				showNotice(error instanceof Error ? error.message : String(error), 4000);
			} finally {
				pendingRef.current = false;
				setBusy(false);
			}
		},
		[agentId, isDsh, props.sessionId, piGoal],
	);

	// Terminal goals remain visible with their objective/progress until the user clears them.
	if (!goal) return null;

	const phaseLabel = goal.phase === "stopped" ? t("sessionGoal.stopped") : goal.phase === "complete" ? t("dshTools.goalPhase.complete") : goal.phase === "paused" ? t("dshTools.goalPhase.paused") : goal.phase === "blocked" ? t("dshTools.goalPhase.blocked") : t("dshTools.goalPhase.active");
	const tasks = runtime?.state?.goal?.taskProgress;
	const progress = tasks ? t("sessionGoal.taskProgress", { current: tasks.completed, max: tasks.total }) : typeof goal.roundsStarted === "number" && typeof goal.maxGoalRounds === "number" ? `${goal.roundsStarted}/${goal.maxGoalRounds}` : undefined;

	const details = (
		<ComposerWidgetFrame className="mx-3 my-1 w-auto" data-testid="session-goal-strip" aria-label={t("sessionGoal.aria")}>
			<div className="flex h-9 w-full items-center gap-2.5 px-3">
				{goal.phase === "complete" ? <CheckCircle2 size={14} aria-hidden="true" className="shrink-0 text-success" /> : <Target size={14} aria-hidden="true" className="shrink-0 text-text-tertiary" />}
				<span className="shrink-0 text-[13px] font-medium leading-6 text-foreground">{phaseLabel}</span>
				<span className="min-w-0 flex-1 truncate text-[13px] leading-5 text-text-tertiary" title={goal.objective}>
					{goal.objective}
				</span>
				{progress ? <span className="shrink-0 text-xs tabular-nums text-text-tertiary">{progress}</span> : null}
				<div className="flex shrink-0 items-center gap-0.5">
					{goal.phase === "active" ? (
						<Button
							variant="ghost"
							size="icon-xs"
							className="size-7 rounded-full text-text-tertiary"
							aria-label={t("dshTools.goalPause")}
							title={t("dshTools.goalPause")}
							disabled={busy || (isDsh && !agentId)}
							onClick={() => {
								void runAction("pause");
							}}
						>
							<Pause size={14} aria-hidden="true" />
						</Button>
					) : null}
					{/* paused 与 blocked 都给出恢复：blocked 若只能清除，条上就没有纠错入口。 */}
					{goal.phase === "paused" || goal.phase === "blocked" || goal.phase === "stopped" ? (
						<Button
							variant="ghost"
							size="icon-xs"
							className="size-7 rounded-full text-text-tertiary"
							aria-label={t("dshTools.goalResume")}
							title={t("dshTools.goalResume")}
							disabled={busy || (isDsh && !agentId)}
							onClick={() => {
								void runAction("resume");
							}}
						>
							<Play size={14} aria-hidden="true" />
						</Button>
					) : null}
					{!isDsh && goal.phase !== "complete" && goal.phase !== "stopped" ? (
						<Button variant="ghost" size="icon-xs" className="size-7 rounded-full text-text-tertiary" aria-label={t("sessionGoal.stop")} title={t("sessionGoal.stop")} disabled={busy} onClick={() => setConfirmStop(true)}>
							<Square size={13} aria-hidden="true" />
						</Button>
					) : null}
					<Button
						variant="ghost"
						size="icon-xs"
						className="size-7 rounded-full text-text-tertiary hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)]"
						aria-label={t("dshTools.goalClear")}
						title={t("dshTools.goalClear")}
						disabled={busy || (isDsh && !agentId)}
						onClick={() => {
							setConfirmClear(true);
						}}
					>
						<Trash2 size={14} aria-hidden="true" />
					</Button>
				</div>
			</div>
			{confirmStop ? (
				<ConfirmDialog
					title={t("sessionGoal.stopConfirmTitle")}
					message={t("sessionGoal.stopConfirmMessage")}
					confirmLabel={t("sessionGoal.stop")}
					onConfirm={() => {
						setConfirmStop(false);
						void runAction("stop");
					}}
					onCancel={() => setConfirmStop(false)}
				/>
			) : null}
			{confirmClear ? (
				<ConfirmDialog
					title={t("dshTools.goalClearConfirmTitle")}
					message={t("dshTools.goalClearConfirmMessage")}
					danger
					confirmLabel={t("dshTools.goalClear")}
					onConfirm={() => {
						setConfirmClear(false);
						void runAction("clear");
					}}
					onCancel={() => {
						setConfirmClear(false);
					}}
				/>
			) : null}
		</ComposerWidgetFrame>
	);
	if (!props.compact) return details;
	return (
		<div className="flex min-w-0 items-center gap-0.5" data-testid="session-goal-summary">
			<Popover>
				<PopoverTrigger asChild>
					<Button variant="ghost" size="sm" className="h-7 min-w-0 max-w-64 gap-1.5 rounded-full border px-2 text-xs" aria-label={t("sessionGoal.aria")} title={goal.objective}>
						<Target size={13} className="shrink-0" aria-hidden="true" />
						<span className="truncate">{goal.objective}</span>
						<span className="shrink-0 text-muted-foreground">
							{phaseLabel}
							{progress ? ` · ${progress}` : ""}
						</span>
					</Button>
				</PopoverTrigger>
				<PopoverContent align="end" className="w-[min(480px,calc(100vw-24px))] p-1">
					{details}
				</PopoverContent>
			</Popover>
			{goal.phase === "active" || goal.phase === "paused" || goal.phase === "blocked" || goal.phase === "stopped" ? (
				<Button variant="ghost" size="icon-xs" className="size-7 shrink-0" disabled={busy || (isDsh && !agentId)} aria-label={goal.phase === "active" ? t("dshTools.goalPause") : t("dshTools.goalResume")} onClick={() => void runAction(goal.phase === "active" ? "pause" : "resume")}>
					{goal.phase === "active" ? <Pause size={13} /> : <Play size={13} />}
				</Button>
			) : null}
		</div>
	);
}
