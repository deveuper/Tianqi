import { GitBranch } from "lucide-react";
import { useEffect, useState } from "react";
import type { SavedSessionBranches as BranchPreviewResult } from "../../../../shared/types/session";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";

function BranchPreviews({ sessionId }: { sessionId: string }) {
	const [result, setResult] = useState<BranchPreviewResult | "error">();
	const [attempt, setAttempt] = useState(0);
	useEffect(() => {
		let cancelled = false;
		void desktopApi.sessions.readSavedBranches(sessionId).then(
			(value) => {
				if (!cancelled) setResult(value);
			},
			() => {
				if (!cancelled) setResult("error");
			},
		);
		return () => {
			cancelled = true;
		};
	}, [sessionId, attempt]);
	if (result === undefined)
		return (
			<p role="status" className="text-xs text-muted-foreground">
				{t("common.loading")}
			</p>
		);
	if (result === "error")
		return (
			<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
				<p role="alert">{t("branch.savedLoadFailed")}</p>
				<Button
					type="button"
					variant="outline"
					size="sm"
					onClick={() => {
						setResult(undefined);
						setAttempt((value) => value + 1);
					}}
				>
					{t("common.retry")}
				</Button>
			</div>
		);
	return (
		<>
			{result.branches.length === 0 && !result.partial && <p className="text-xs text-muted-foreground">{t("branch.savedEmpty")}</p>}
			<div className="max-h-[min(50vh,24rem)] space-y-1 overflow-auto">
				{result.branches.map(({ leafId, messages }) => (
					<details key={leafId} className="rounded-md border border-border-subtle">
						<summary className="cursor-pointer rounded-md px-2 py-1.5 text-xs outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring">
							<span className="inline-block max-w-[calc(100%-1rem)] truncate align-bottom">{messages[0].text.trim()}</span>
						</summary>
						<ol className="space-y-2 border-t border-border-subtle px-2 py-2">
							{messages.map(({ role, text }, index) => (
								<li key={index} className="space-y-1 text-xs">
									<p className="font-medium text-muted-foreground">{t(role === "user" ? "session.trajectory.kind.user" : "session.trajectory.kind.assistant")}</p>
									<p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
								</li>
							))}
						</ol>
					</details>
				))}
			</div>
			{result.partial && <p className="text-xs text-muted-foreground">{t("branch.savedPartial")}</p>}
		</>
	);
}

export function SavedSessionBranches({ sessionId }: { sessionId: string }) {
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Button type="button" variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground hover:text-foreground" title={t("branch.savedTitle")} aria-label={t("branch.savedTitle")}>
					<GitBranch className="size-3.5" aria-hidden="true" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="end" aria-label={t("branch.savedTitle")} className="w-96 max-w-[calc(100vw-2rem)] space-y-2 p-3">
				<h2 className="text-sm font-medium">{t("branch.savedTitle")}</h2>
				<p className="text-xs text-muted-foreground">{t("branch.savedDescription")}</p>
				<BranchPreviews sessionId={sessionId} />
			</PopoverContent>
		</Popover>
	);
}
