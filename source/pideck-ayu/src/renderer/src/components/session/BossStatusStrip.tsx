import { ArrowLeftRight, Check, CircleAlert, LoaderCircle, Square, X } from "lucide-react";
import type { BossWidgetActivity, BossWidgetState } from "../../../../shared/types/boss";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";

function activityLabel(activity: BossWidgetActivity) {
	if (activity.phase === "running" && activity.step === "responding") return t("boss.activity.responding");
	if (activity.phase === "running" && activity.step === "tool") return activity.tool ? t("boss.activity.namedTool", { tool: activity.tool }) : t("boss.activity.tool");
	return t(`boss.activity.${activity.phase}`);
}

/** A single composer row owned by the latest validated Pi widget. */
export function BossStatusStrip({ snapshot, onOpen, onCancel }: { snapshot?: BossWidgetState; onOpen: () => void; onCancel?: () => void }) {
	if (!snapshot || (!snapshot.enabled && !snapshot.groups.length && !snapshot.activity)) return null;
	const activity = snapshot.activity;
	const phase = activity?.phase;
	const busy = phase === "starting" || phase === "running" || phase === "cancelling";
	const Icon = busy ? LoaderCircle : phase === "completed" ? Check : phase === "failed" ? CircleAlert : phase === "cancelled" ? X : ArrowLeftRight;
	return (
		<section className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border bg-card px-3 py-1.5" data-testid="boss-status" aria-label={t("boss.sessionStatus")}>
			<div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs" role="status" aria-atomic="true">
				<Icon className={`size-3.5 shrink-0 ${busy ? "text-primary motion-safe:animate-spin" : phase === "failed" ? "text-destructive" : "text-muted-foreground"}`} aria-hidden="true" />
				<strong className="text-sm font-medium">Boss</strong>
				{activity && <span className="min-w-0 break-all font-medium">{activity.participant}</span>}
				{activity?.from && <span className="min-w-0 break-all text-muted-foreground">{t("boss.activity.source", { source: activity.from })}</span>}
				<span className={phase === "failed" ? "text-destructive" : "text-muted-foreground"}>{activity ? activityLabel(activity) : t(snapshot.enabled ? "boss.enabled" : "boss.disabled")}</span>
			</div>
			<div className="ml-auto flex gap-1">
				{onCancel && (
					<Button size="sm" variant="outline" className="motion-reduce:transition-none" onClick={onCancel}>
						<Square className="size-3" aria-hidden="true" />
						{t("boss.cancel")}
					</Button>
				)}
				<Button size="sm" variant="ghost" className="motion-reduce:transition-none" onClick={onOpen} aria-label={t("boss.openHandoff")}>
					{t("boss.handoff")}
				</Button>
			</div>
		</section>
	);
}
