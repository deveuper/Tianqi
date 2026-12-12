import { useMemo, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { Edit, Play, Plus, Trash2 } from "lucide-react";
import { automationActiveRunsAtom, automationRunsAtom, automationTasksAtom } from "../../atoms/automation-atoms";
import { projectInventoryAtom } from "../../atoms/project-atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { showNotice } from "../../utils/notice";
import { Badge } from "../ui-shadcn/badge";
import { Button } from "../ui-shadcn/button";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../ui-shadcn/alert-dialog";
import { Switch } from "../ui-shadcn/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "../ui-shadcn/table";
import type { AutomationRun, AutomationTask, AutomationTaskSummary } from "../../../../shared/types";

interface AutomationTaskListProps {
	/** Omit for the cross-project overview; a project page owns one task table. */
	projectId?: string;
	onEditTask: (task: AutomationTask) => void;
	onCreateTask: () => void;
}

type TaskAction = "toggle" | "runNow" | "deleteTask" | "submitted";

function formatTime(timestamp?: number): string {
	if (!timestamp) return "-";
	return new Date(timestamp).toLocaleString(undefined, {
		month: "numeric",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function runStatusLabel(status: AutomationRun["status"]): string {
	switch (status) {
		case "queued":
			return t("automation.status.queued");
		case "starting":
			return t("automation.status.starting");
		case "running":
			return t("automation.status.running");
		case "succeeded":
			return t("automation.status.succeeded");
		case "aborted":
			return t("automation.status.aborted");
		case "skipped":
			return t("automation.status.skipped");
		case "timed-out":
			return t("automation.status.timedOut");
		case "interrupted":
			return t("automation.status.interrupted");
		case "budget-exhausted":
		case "failed":
			return t("automation.status.failed");
	}
}

function runStatusTone(status: AutomationRun["status"]): string {
	if (status === "succeeded") return "border-emerald-500/30 bg-emerald-500/15 text-emerald-500";
	if (status === "failed" || status === "timed-out" || status === "budget-exhausted" || status === "interrupted") {
		return "border-destructive/30 bg-destructive/15 text-destructive";
	}
	if (status === "aborted") return "border-amber-500/30 bg-amber-500/15 text-amber-500";
	if (status === "queued" || status === "starting" || status === "running") {
		return "border-sky-500/30 bg-sky-500/15 text-sky-500";
	}
	return "border-border bg-muted/50 text-muted-foreground";
}

/**
 * Project-owned automation task table. A task is durable configuration; rows show
 * its schedule and most recent run, while each trigger still creates a fresh Agent session.
 */
export function AutomationTaskList({ projectId, onEditTask, onCreateTask }: AutomationTaskListProps) {
	const allTasks = useAtomValue(automationTasksAtom);
	const activeRuns = useAtomValue(automationActiveRunsAtom);
	const activeByTask = useMemo(() => new Map(activeRuns.map((run) => [run.taskId, run])), [activeRuns]);
	const runs = useAtomValue(automationRunsAtom);
	const projects = useAtomValue(projectInventoryAtom);
	const tasks = useMemo(() => (projectId ? allTasks.filter((task) => task.projectId === projectId) : allTasks), [allTasks, projectId]);

	const [deletingTask, setDeletingTask] = useState<AutomationTaskSummary | null>(null);
	const [deleteError, setDeleteError] = useState("");
	const inFlight = useRef(new Map<string, TaskAction>());
	const [pending, setPending] = useState(new Map<string, TaskAction>());
	const isDeleting = !!deletingTask && pending.get(deletingTask.id) === "deleteTask";

	const projectMap = useMemo(() => new Map(projects.map((project) => [project.id, project.name])), [projects]);
	const latestRunByTaskId = useMemo(() => {
		const result = new Map<string, AutomationRun>();
		for (const run of runs) {
			if (!result.has(run.taskId)) result.set(run.taskId, run);
		}
		return result;
	}, [runs]);

	// 同步拦截 React 更新按钮前的重复事件。每个任务独立，其他行仍可操作。
	const act = async (task: AutomationTaskSummary, action: Exclude<TaskAction, "submitted">, execute: () => Promise<void>) => {
		if (inFlight.current.has(task.id) || (action === "runNow" && activeByTask.has(task.id))) return;
		inFlight.current.set(task.id, action);
		setPending(new Map(inFlight.current));
		try {
			await execute();
		} catch (error) {
			const message = t("automation.actionFailed", { action: t(`automation.${action}`), error: error instanceof Error ? error.message : String(error) });
			if (action === "deleteTask") setDeleteError(message);
			else showNotice(message, 4000, "error", task.name);
		} finally {
			inFlight.current.delete(task.id);
			setPending(new Map(inFlight.current));
		}
	};

	const handleToggleEnable = (task: AutomationTaskSummary, enabled: boolean) =>
		act(task, "toggle", async () => {
			const updated = await desktopApi.automation.updateTask(task.id, { enabled });
			showNotice(t(updated.enabled ? "automation.enabled" : "automation.disabled"), 2000, "info", task.name);
		});

	const handleRunNow = (task: AutomationTaskSummary) =>
		act(task, "runNow", async () => {
			const run = await desktopApi.automation.runNow(task.id);
			if (run.status === "queued" || run.status === "starting" || run.status === "running") {
				showNotice(t("automation.runSubmitted"), 2500, "info", task.name);
				// 接收确认可能早于运行快照。只覆盖双击间隔，快照丢失也不会永久锁住按钮。
				inFlight.current.set(task.id, "submitted");
				setPending(new Map(inFlight.current));
				await new Promise((resolve) => setTimeout(resolve, 650));
				return;
			}
			const label = run.skippedReason === "task-already-running" ? t("automation.runSkippedBusy") : runStatusLabel(run.status);
			showNotice(label, 3500, run.status === "succeeded" ? "info" : run.status === "skipped" ? "warning" : "error", task.name);
		});

	const handleConfirmDelete = (task: AutomationTaskSummary) =>
		act(task, "deleteTask", async () => {
			setDeleteError("");
			const deleted = await desktopApi.automation.deleteTask(task.id);
			showNotice(t(deleted ? "automation.taskDeleted" : "automation.taskMissing"), 2500, deleted ? "info" : "warning", task.name);
			setDeletingTask(null);
		});

	if (tasks.length === 0) {
		return (
			<div className="flex h-64 flex-col items-center justify-center gap-3 text-center">
				<div className="text-sm font-medium text-foreground">{projectId ? t("automation.emptyProjectTasks") : t("automation.emptyTasks")}</div>
				<p className="max-w-md text-xs text-muted-foreground">{t("automation.emptyTasksDesc")}</p>
				<Button size="sm" onClick={onCreateTask} className="h-8 gap-1.5 text-xs">
					<Plus className="size-3.5" />
					{t("automation.createTask")}
				</Button>
			</div>
		);
	}

	return (
		<div className="flex min-w-0 flex-col gap-3">
			<div className="flex items-center justify-between gap-3">
				<span className="text-xs text-muted-foreground">
					{t("automation.tasksTab")} ({tasks.length})
				</span>
				<span className="text-[11px] text-muted-foreground">{t("automation.freshSessionHint")}</span>
			</div>

			<div className="overflow-hidden rounded-lg border border-border/60 bg-bg-panel/30">
				<Table>
					<TableHeader>
						<TableRow>
							<TableHead>{t("automation.table.task")}</TableHead>
							{!projectId && <TableHead>{t("automation.project")}</TableHead>}
							<TableHead>{t("automation.table.schedule")}</TableHead>
							<TableHead>{t("automation.table.status")}</TableHead>
							<TableHead>{t("automation.table.nextRun")}</TableHead>
							<TableHead>{t("automation.table.lastRun")}</TableHead>
							<TableHead className="w-px text-right">{t("automation.table.actions")}</TableHead>
						</TableRow>
					</TableHeader>
					<TableBody>
						{tasks.map((task) => {
							const active = activeByTask.get(task.id);
							const action = pending.get(task.id);
							const busy = !!action;
							const isTriggering = action === "runNow";
							const progress = isTriggering ? t("automation.submitting") : action === "toggle" ? t("common.saving") : action === "deleteTask" ? t("common.deleting") : active ? runStatusLabel(active.status) : action === "submitted" ? t("automation.submitted") : null;
							const latestRun = latestRunByTaskId.get(task.id);
							const schedule = task.schedule.type === "cron" ? task.schedule.expression : t("automation.manualTrigger");

							return (
								<TableRow key={task.id}>
									<TableCell className="min-w-56 whitespace-normal">
										<div className="flex min-w-0 flex-col gap-1">
											<div className="flex min-w-0 items-center gap-1.5">
												<span className="truncate text-xs font-medium text-foreground">{task.name}</span>
												{task.mode === "plan" && (
													<Badge variant="outline" className="h-5 px-1.5 text-[10px] font-normal">
														{t("app.composerModePlan")}
													</Badge>
												)}
												{task.mode === "goal" && <Badge className="h-5 border-amber-500/30 bg-amber-500/15 px-1.5 text-[10px] font-normal text-amber-600">{t("app.composerModeGoal")}</Badge>}
											</div>
											<p className="max-w-80 truncate font-mono text-[11px] text-muted-foreground" title={task.prompt}>
												{task.prompt}
											</p>
										</div>
									</TableCell>
									{!projectId && (
										<TableCell className="max-w-36 truncate text-xs text-muted-foreground" title={projectMap.get(task.projectId) ?? task.projectId}>
											{projectMap.get(task.projectId) ?? task.projectId}
										</TableCell>
									)}
									<TableCell>
										<span className="font-mono text-[11px] text-muted-foreground" title={schedule}>
											{schedule}
										</span>
									</TableCell>
									<TableCell>
										<Badge role="status" className={`h-5 border px-1.5 text-[10px] font-normal ${progress ? "animate-pulse border-sky-500/30 bg-sky-500/15 text-sky-500" : task.enabled ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-500" : "border-border bg-muted/50 text-muted-foreground"}`}>
											{progress ?? (task.enabled ? t("automation.enabled") : t("automation.disabled"))}
										</Badge>
									</TableCell>
									<TableCell className="text-[11px] text-muted-foreground">{task.nextRunAt ? formatTime(task.nextRunAt) : t("automation.manualTrigger")}</TableCell>
									<TableCell>
										{latestRun ? (
											<div className="flex flex-col gap-1">
												<Badge className={`h-5 w-fit border px-1.5 text-[10px] font-normal ${runStatusTone(latestRun.status)}`}>{runStatusLabel(latestRun.status)}</Badge>
												<span className="text-[11px] text-muted-foreground">{formatTime(latestRun.updatedAt)}</span>
											</div>
										) : (
											<span className="text-[11px] text-muted-foreground">{t("automation.neverRun")}</span>
										)}
									</TableCell>
									<TableCell>
										<div className="flex items-center justify-end gap-1">
											<Switch checked={task.enabled} disabled={busy} aria-busy={action === "toggle"} onCheckedChange={(checked) => handleToggleEnable(task, checked)} aria-label={`${t("automation.toggle")} · ${task.name}`} />
											<Button type="button" variant="ghost" size="icon-sm" className="size-7 text-emerald-500 hover:bg-emerald-500/10 hover:text-emerald-500" disabled={!!active || busy} aria-busy={isTriggering} title={t("automation.runNow")} aria-label={t("automation.runNow")} onClick={() => handleRunNow(task)}>
												{isTriggering ? <span aria-hidden="true" className="size-3.5 animate-pideck-spin rounded-full border-2 border-current border-t-transparent" /> : <Play className="size-3.5" />}
											</Button>
											<Button type="button" variant="ghost" size="icon-sm" disabled={busy} className="size-7 text-muted-foreground hover:bg-muted hover:text-foreground" title={t("automation.editTask")} aria-label={t("automation.editTask")} onClick={() => onEditTask(task)}>
												<Edit className="size-3.5" />
											</Button>
											<Button
												type="button"
												variant="ghost"
												size="icon-sm"
												disabled={busy}
												className="size-7 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
												title={t("automation.deleteTask")}
												aria-label={t("automation.deleteTask")}
												onClick={() => {
													setDeleteError("");
													setDeletingTask(task);
												}}
											>
												<Trash2 className="size-3.5" />
											</Button>
										</div>
									</TableCell>
								</TableRow>
							);
						})}
					</TableBody>
				</Table>
			</div>

			{deletingTask && (
				<AlertDialog
					open
					onOpenChange={(open) => {
						if (!open && !inFlight.current.has(deletingTask.id)) setDeletingTask(null);
					}}
				>
					<AlertDialogContent aria-busy={isDeleting}>
						<AlertDialogHeader>
							<AlertDialogTitle>{t("automation.deleteTask")}</AlertDialogTitle>
							<AlertDialogDescription>{t("automation.deleteConfirm", { name: deletingTask.name })}</AlertDialogDescription>
						</AlertDialogHeader>
						{deleteError && (
							<p role="alert" className="break-words text-xs text-destructive">
								{deleteError}
							</p>
						)}
						<AlertDialogFooter>
							<AlertDialogCancel disabled={isDeleting}>{t("common.cancel")}</AlertDialogCancel>
							<Button type="button" variant="destructive" disabled={isDeleting} aria-busy={isDeleting} loading={isDeleting} onClick={() => handleConfirmDelete(deletingTask)}>
								{isDeleting ? t("common.deleting") : t("automation.delete")}
							</Button>
						</AlertDialogFooter>
					</AlertDialogContent>
				</AlertDialog>
			)}
		</div>
	);
}
