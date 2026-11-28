import { useEffect, useState } from "react";
import { ArrowRight, LoaderCircle, Wrench } from "lucide-react";
import { isMoaRunActive, type MoaRunSnapshot, type MoaRunPhase } from "../../../../shared/moaRunState";
import { moaEventRole, moaRoleActivity } from "../../utils/moaRoleActivity";
import { t } from "../../i18n";
import { moaCopy as c } from "../../i18n/moaCopy";
import { Button } from "../ui-shadcn/button";

export function MoaDiscussionDetails({ snapshot, historical = false, onInspectChild }: { snapshot: MoaRunSnapshot; historical?: boolean; onInspectChild?: (childId: string) => void }) {
	const [now, setNow] = useState(Date.now);
	const live = !historical && isMoaRunActive(snapshot);
	useEffect(() => {
		if (!live) return;
		const timer = window.setInterval(() => setNow(Date.now()), 1000);
		return () => window.clearInterval(timer);
	}, [live]);
	const phases: MoaRunPhase[] = snapshot.implement ? ["discussion", "review", "decision", "execution", "audit"] : ["discussion", "review", "decision"];
	return (
		<div className="space-y-5 text-sm" data-testid="moa-discussion-details">
			<div className="rounded-xl border bg-muted/20 p-4">
				<p className="whitespace-pre-wrap break-words font-medium">{snapshot.task}</p>
				<p className="mt-2 text-xs text-muted-foreground">
					{historical ? `${t("moaDiscussion.history")} · ` : ""}
					{t("moaDiscussion.round", { round: snapshot.round, rounds: snapshot.rounds === -1 ? "∞" : snapshot.rounds })} · {t(`moaDiscussion.status.${snapshot.status}`)}
				</p>
			</div>
			<div className="moa-phase-flow flex flex-wrap items-center gap-2" aria-label={c("handoff")} data-testid="moa-phase-flow">
				{phases.map((phase, index) => (
					<div key={phase} className="flex items-center gap-2">
						<span aria-current={snapshot.phase === phase ? "step" : undefined} className={`rounded-full border px-3 py-1.5 text-xs ${snapshot.phase === phase ? "border-primary/30 bg-primary/10 text-primary" : "text-muted-foreground"}`}>
							{t(`moaDiscussion.phase.${phase}`)}
						</span>
						{index < phases.length - 1 ? <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" /> : null}
					</div>
				))}
			</div>
			<div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-label={c("roleStatus")}>
				{snapshot.roles.map((role, index) => {
					const activity = moaRoleActivity(snapshot, role, historical, now);
					const event = activity.event;
					return (
						<div key={role.agent} className={`moa-role-card min-w-0 space-y-2 rounded-xl border p-3 ${activity.active ? "border-primary/40 bg-primary/5" : "bg-card"}`} data-testid="moa-role-card" data-active={activity.active}>
							<div className="flex items-center gap-2">
								<span data-testid="moa-role-avatar" aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${index % 2 ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
									{index + 1}
								</span>
								<div className="min-w-0 flex-1">
									<p className="m-0 truncate font-medium">{role.name}</p>
									<p className="m-0 truncate text-xs text-muted-foreground" title={role.model}>
										{role.model.slice(role.model.indexOf("/") + 1)}
									</p>
								</div>
								{activity.active ? <LoaderCircle aria-hidden="true" className="size-4 text-primary animate-pideck-spin" /> : null}
							</div>
							<div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
								<span>{t(`moaDiscussion.${role.kind}`)}</span>
								<span className={activity.state === "roleFailed" ? "text-destructive" : ""}>{c(activity.state)}</span>
							</div>
							{event ? (
								<>
									<div className="flex flex-wrap gap-3 text-[11px] text-muted-foreground">
										{event.toolCount !== undefined ? (
											<span>
												{c("tools")} {event.toolCount}
											</span>
										) : null}
										{event.turnCount !== undefined ? (
											<span>
												{c("turns")} {event.turnCount}
											</span>
										) : null}
										{event.durationMs !== undefined ? <span className="tabular-nums">{Math.round(event.durationMs / 1000)}s</span> : null}
									</div>
									{event.currentTool ? (
										<p className="m-0 flex min-w-0 items-center gap-1.5 text-xs">
											<Wrench className="size-3 shrink-0" />
											<span className="truncate" title={event.currentPath}>
												{event.currentTool}
											</span>
											{event.currentToolStartedAt && activity.active ? <span className="shrink-0 tabular-nums text-muted-foreground">{Math.max(0, Math.floor((now - event.currentToolStartedAt) / 1000))}s</span> : null}
										</p>
									) : null}
									<p className="m-0 line-clamp-3 whitespace-pre-wrap break-words text-xs text-muted-foreground">{event.text || c("noOutput")}</p>
								</>
							) : null}
							{activity.stale ? (
								<p role="status" className="m-0 text-xs text-muted-foreground">
									{c("staleActivity")}
								</p>
							) : null}
						</div>
					);
				})}
			</div>
			<p className="text-xs text-muted-foreground">{t(snapshot.implement ? "moaDiscussion.implementation" : "moaDiscussion.readOnly")}</p>
			<div className="space-y-4">
				{snapshot.events.map((event, index) => {
					const role = moaEventRole(snapshot, event);
					const roleIndex = role ? snapshot.roles.indexOf(role) : -1;
					const right = roleIndex >= 0 && roleIndex % 2 === 1;
					const preview = event.text.split(/\r?\n/).find((line) => line.trim()) ?? event.state;
					return (
						<div key={`${event.at}-${index}`} data-testid="moa-event" className={`flex gap-2 ${right ? "flex-row-reverse" : "flex-row"}`}>
							<span data-testid="moa-role-avatar" aria-hidden="true" className={`mt-1 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${right ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground"}`}>
								{roleIndex >= 0 ? roleIndex + 1 : Array.from(event.role.trim())[0] || "·"}
							</span>
							<details className={`min-w-0 flex-1 rounded-xl border p-4 sm:max-w-[88%] ${right ? "bg-primary/5" : "bg-muted/30"}`}>
								<summary className="cursor-pointer">
									<span className="font-medium">{role?.name ?? event.role}</span>
									<span className="ml-2 text-xs text-muted-foreground">
										{t("moaDiscussion.round", { round: event.round, rounds: snapshot.rounds === -1 ? "∞" : snapshot.rounds })} · {t(`moaDiscussion.phase.${event.phase}`)}
									</span>
									<span className="mt-2 block line-clamp-3 whitespace-pre-wrap break-words text-sm leading-relaxed">{preview}</span>
								</summary>
								<div className="mt-3 space-y-2 border-t pt-3">
									{role?.model ? <p className="break-all text-xs text-muted-foreground">{role.model}</p> : null}
									<pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{event.text}</pre>
									{event.currentTool ? (
										<p className="break-words text-xs text-muted-foreground">
											{c("tools")} · {event.currentTool}
											{event.currentPath ? ` · ${event.currentPath}` : ""}
										</p>
									) : null}
									{event.childId && onInspectChild ? (
										<Button variant="outline" size="sm" onClick={() => onInspectChild(event.childId!)}>
											{c("fullActivity")}
										</Button>
									) : null}
								</div>
							</details>
						</div>
					);
				})}
			</div>
			{snapshot.results.length > 0 && (
				<div>
					<p className="font-medium">{t("moaDiscussion.outputs")}</p>
					<div className="mt-2 space-y-3">
						{snapshot.results.map((result, index) => (
							<details key={`${index}-${result.slice(0, 20)}`} className="rounded-xl border p-4">
								<summary className="cursor-pointer">
									<span data-testid="moa-conclusion" className="line-clamp-2 whitespace-pre-wrap break-words">
										{result
											.split(/\r?\n/)
											.filter((line) => line.trim())
											.slice(0, 2)
											.join("\n")}
									</span>
								</summary>
								<pre className="mt-3 whitespace-pre-wrap break-words border-t pt-3 font-sans text-sm leading-relaxed">{result}</pre>
							</details>
						))}
					</div>
				</div>
			)}
			<p className="text-xs text-muted-foreground">{t("moaDiscussion.acceptance")}</p>
		</div>
	);
}
