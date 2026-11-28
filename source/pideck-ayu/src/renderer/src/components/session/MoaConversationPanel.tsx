import { useSetAtom } from "jotai";
import { Maximize2 } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import { sessionMoaWorkbenchOpenAtomFamily } from "../../atoms/subagent-panel-atoms";
import { useSessionMoa } from "../../hooks/useSessionMoa";
import { t } from "../../i18n";
import { moaCopy as c } from "../../i18n/moaCopy";
import { Button } from "../ui-shadcn/button";
import { MoaRunControls } from "./MoaRunControls";

const { Chat: MessagesSquare } = workspaceIcons;

export function MoaConversationPanel({ sessionId }: { sessionId: string }) {
	const moa = useSessionMoa(sessionId);
	const openWorkbench = useSetAtom(sessionMoaWorkbenchOpenAtomFamily(sessionId));
	if (!moa.snapshot) return null;
	const snapshot = moa.snapshot;
	const last = snapshot.events.at(-1);
	return (
		<section className="space-y-2 rounded-xl border bg-card p-3" data-testid="moa-conversation-panel">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-2 text-sm">
					<MessagesSquare className={`size-4 shrink-0 ${moa.active ? "text-primary motion-safe:animate-pulse" : "text-muted-foreground"}`} />
					<strong>MOA</strong>
					<span className="text-xs text-muted-foreground">
						{t(`moaDiscussion.status.${snapshot.status}`)} · {t(`moaDiscussion.phase.${snapshot.phase}`)}
					</span>
				</div>
				<MoaRunControls sessionId={sessionId} />
			</div>
			<div className="flex flex-wrap gap-1.5 text-xs text-muted-foreground">
				{snapshot.roles.map((role, index) => (
					<span key={role.agent} className="rounded-full bg-muted px-2 py-1" title={role.model}>
						{index + 1} · {role.name}
					</span>
				))}
			</div>
			<p className={`m-0 line-clamp-2 whitespace-pre-wrap break-words text-xs ${snapshot.status === "failed" ? "text-destructive" : "text-muted-foreground"}`}>{last?.text || snapshot.task}</p>
			<Button className="w-full justify-between" size="sm" variant="outline" onClick={() => openWorkbench(true)}>
				<span>{c("workbench")}</span>
				<Maximize2 className="size-3" />
			</Button>
		</section>
	);
}
