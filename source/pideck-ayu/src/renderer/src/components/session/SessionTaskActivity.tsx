import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { Bot, ChevronRight, ListTodo, MessagesSquare } from "lucide-react";
import { sessionRuntimeBySessionIdAtomFamily, sessionRuntimeUiBySessionIdAtomFamily } from "../../atoms";
import { sessionMoaWorkbenchOpenAtomFamily, sessionSubagentPanelAtomFamily, sessionTaskActivityOpenAtomFamily } from "../../atoms/subagent-panel-atoms";
import { useSessionMoa } from "../../hooks/useSessionMoa";
import { useSessionSubagents } from "../../hooks/useSessionSubagents";
import { t } from "../../i18n";
import { activeSessionSubagents } from "../../utils/sessionTaskActivity";
import { pendingSessionRequests } from "../../utils/sessionOverview";
import { SessionOverview } from "./SessionOverview";
import { Button } from "../ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";
import { moaCopy as c } from "../../i18n/moaCopy";
import { MoaRunControls } from "./MoaRunControls";
import { MoaDiscussionDetails } from "./MoaDiscussionDetails";
import { SessionGoalStrip } from "./SessionGoalStrip";
import { subagentStatusLabelSuffix } from "./subagentStatus";

const activityClock = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** One compact entry point; historical child records never imply current activity. */
export function SessionTaskActivity({ sessionId }: { sessionId: string }) {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const ui = useAtomValue(sessionRuntimeUiBySessionIdAtomFamily(sessionId));
	const { entries } = useSessionSubagents(sessionId);
	const activeChildren = activeSessionSubagents(entries, runtime, ui);
	const moa = useSessionMoa(sessionId);
	const setPanel = useSetAtom(sessionSubagentPanelAtomFamily(sessionId));
	const [open, setOpen] = useAtom(sessionTaskActivityOpenAtomFamily(sessionId));
	const [discussionOpen, setDiscussionOpen] = useAtom(sessionMoaWorkbenchOpenAtomFamily(sessionId));
	const working = runtime?.status === "running" || activeChildren.length > 0 || moa.active;
	const pending = pendingSessionRequests(runtime, ui);
	const waiting = pending > 0 ? t("sessionTask.waiting", { count: pending }) : undefined;
	const ordered = [...activeChildren, ...entries.filter((entry) => !activeChildren.includes(entry))];
	const inspectChild = (id?: string) => {
		setOpen(false);
		setDiscussionOpen(false);
		setPanel((current) => ({ ...current, open: true, selectedId: id ?? current.selectedId }));
	};
	const lastEvent = moa.snapshot?.events.at(-1);
	const moaStartedAt = moa.snapshot?.events[0]?.at;
	return (
		<>
			<SessionGoalStrip sessionId={sessionId} compact />
			<Popover open={open} onOpenChange={setOpen}>
				<PopoverTrigger asChild>
					<Button variant="ghost" size="sm" className="h-7 max-w-48 gap-1.5 px-2 text-xs" aria-label={waiting ?? t("sessionTask.open")} title={waiting ?? t("sessionTask.open")} data-testid="session-task-trigger" data-active={working}>
						{moa.active ? <MessagesSquare size={14} className="text-primary motion-safe:animate-pulse" /> : <ListTodo size={14} className={working ? "text-primary motion-safe:animate-pulse" : "text-muted-foreground"} />}
						{moa.active ? <span className="truncate">{t("sessionTask.discussionRound", { round: moa.snapshot!.round, rounds: moa.snapshot!.rounds === -1 ? "∞" : moa.snapshot!.rounds })}</span> : activeChildren.length > 0 ? <span className="truncate">{activeChildren.map((entry) => entry.type).join(" · ")}</span> : null}
						{activeChildren.length > 0 ? <span className="tabular-nums">{activeChildren.length}</span> : null}
						{waiting ? <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 text-amber-800 dark:text-amber-300">{waiting}</span> : !moa.active && !activeChildren.length && <span className="hidden lg:inline">{t("sessionTask.short")}</span>}
					</Button>
				</PopoverTrigger>
				<PopoverContent align="end" className="max-h-[min(75vh,var(--radix-popover-content-available-height))] w-[min(384px,calc(100vw-24px))] space-y-3 overflow-y-auto overscroll-contain p-3" data-testid="session-task-panel">
					<div className="flex items-center justify-between gap-2 text-xs">
						<span className="font-medium">{t("sessionTask.title")}</span>
						<span className="text-muted-foreground">{waiting ?? (working ? t("sessionSubagents.status.running") : t("sessionTask.idle"))}</span>
					</div>
					{open && <SessionOverview key={sessionId} sessionId={sessionId} />}
					{moa.snapshot ? (
						<Button
							variant="ghost"
							className="h-auto w-full justify-start gap-2 rounded-md border p-2 text-left"
							onClick={() => {
								setOpen(false);
								setDiscussionOpen(true);
							}}
							aria-label={t("sessionTask.inspectDiscussion")}
						>
							<MessagesSquare size={15} className={moa.active ? "shrink-0 text-primary motion-safe:animate-pulse" : "shrink-0 text-muted-foreground"} />
							<div className="min-w-0 flex-1 space-y-1 text-xs">
								<div>
									{t("sessionTask.discussionRound", { round: moa.snapshot.round, rounds: moa.snapshot.rounds === -1 ? "∞" : moa.snapshot.rounds })} · {t(`moaDiscussion.phase.${moa.snapshot.phase}`)}
								</div>
								<p className="m-0 truncate text-muted-foreground">{moa.snapshot.roles.map((role) => role.name).join(" · ")}</p>
								<p className="m-0 line-clamp-2 whitespace-normal text-muted-foreground">{lastEvent?.text ?? moa.snapshot.task}</p>
								{moaStartedAt && (
									<span className="block tabular-nums text-[10px] text-muted-foreground">
										{activityClock(moaStartedAt)}–{activityClock(moa.snapshot.updatedAt)}
									</span>
								)}
								{moa.historical && <span className="text-muted-foreground">{t("sessionTask.history")}</span>}
							</div>
							<ChevronRight size={14} className="shrink-0" />
						</Button>
					) : null}
					<div className="space-y-1 border-t pt-2">
						<div className="flex items-center justify-between text-xs text-muted-foreground">
							<span>{t("sessionSubagents.title")}</span>
							{entries.length > 0 && (
								<Button variant="ghost" size="icon-xs" className="size-6" aria-label={t("sessionSubagents.inspect")} onClick={() => inspectChild()}>
									<ChevronRight size={13} />
								</Button>
							)}
						</div>
						{entries.length === 0 ? (
							<p className="m-0 py-2 text-xs text-muted-foreground">{t("sessionTask.noChildren")}</p>
						) : (
							<div className="max-h-64 overflow-y-auto">
								{ordered.map((entry) => (
									<Button key={entry.id} variant="ghost" className="h-auto w-full justify-start gap-2 px-1 py-2 text-left text-xs" onClick={() => inspectChild(entry.id)}>
										<Bot size={14} className={activeChildren.includes(entry) ? "shrink-0 text-primary motion-safe:animate-pulse" : "shrink-0 text-muted-foreground"} />
										<span className="min-w-0 flex-1">
											<span className="block truncate font-medium">{entry.type}</span>
											<span className="block truncate text-muted-foreground">{entry.description}</span>
											{entry.startedAt && (
												<span className="block text-[10px] tabular-nums text-muted-foreground">
													{activityClock(entry.startedAt)}–{entry.completedAt ? activityClock(entry.completedAt) : "…"}
												</span>
											)}
										</span>
										<span className="shrink-0 text-muted-foreground">{t(`sessionSubagents.status.${subagentStatusLabelSuffix(entry.status)}`)}</span>
										<ChevronRight size={13} />
									</Button>
								))}
							</div>
						)}
					</div>
				</PopoverContent>
			</Popover>
			<Dialog open={discussionOpen} onOpenChange={setDiscussionOpen}>
				<DialogContent size="xl" className="flex h-[min(850px,90vh)] max-h-[90vh] w-[calc(100vw-32px)] min-w-0 flex-col overflow-hidden p-0 sm:max-w-[1280px]" data-testid="moa-discussion-panel">
					<DialogHeader className="shrink-0 border-b p-4 pr-12 text-left">
						<div className="flex flex-wrap items-center justify-between gap-3">
							<DialogTitle>{c("workbenchTitle")}</DialogTitle>
							<MoaRunControls sessionId={sessionId} />
						</div>
						<DialogDescription className="text-xs">{c("mechanism")}</DialogDescription>
					</DialogHeader>
					<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">{moa.snapshot && <MoaDiscussionDetails snapshot={moa.snapshot} historical={moa.historical} onInspectChild={inspectChild} />}</div>
				</DialogContent>
			</Dialog>
		</>
	);
}
