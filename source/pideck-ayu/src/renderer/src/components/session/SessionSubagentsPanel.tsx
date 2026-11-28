import { useAtom, useAtomValue } from "jotai";
import { useEffect, useState } from "react";
import { Bot, Brain, ExternalLink, RefreshCw, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import type { PiSubagentEntry } from "../../../../shared/types";
import { sessionSubagentPanelAtomFamily } from "../../atoms/subagent-panel-atoms";
import { sessionRuntimeBySessionIdAtomFamily } from "../../atoms";
import { desktopApi } from "../../desktopApi";
import { useSessionTimelineController } from "../../hooks/useSessionTimelineController";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { Dialog, DialogPortal, DialogTitle } from "../ui-shadcn/dialog";
import { ChatSessionPane } from "./ChatSessionPane";
import { SessionMessageTimeline } from "./SessionMessageTimeline";
import { useSessionPaneServices } from "./SessionPaneServices";
import { MarkdownStream } from "./MarkdownStream";
import { isSubagentRunLost, subagentStatusLabelSuffix } from "./subagentStatus";
import { toThinkingPickerLevels } from "./sessionPickerOptions";

/** Side-by-side child tabs use the ordinary session RPC/timeline/composer, not a new agent runtime. */
export function SessionSubagentsPanel(props: { sessionId: string; entries: PiSubagentEntry[]; onOpenChildSession?: (sessionId: string) => void }) {
	const [panel, setPanel] = useAtom(sessionSubagentPanelAtomFamily(props.sessionId));
	const entry = props.entries.find((candidate) => candidate.id === panel.selectedId) ?? props.entries[0];
	const childSessionId = entry?.childSessionId !== props.sessionId ? entry?.childSessionId : undefined;
	const status = entry && isSubagentRunLost(entry, Date.now()) ? "stopped" : (entry?.status ?? "queued");
	return (
		<Dialog open={panel.open} modal={false} onOpenChange={(open) => setPanel((current) => ({ ...current, open }))}>
			<DialogPortal>
				<DialogPrimitive.Content
					data-testid="session-subagents-panel"
					aria-describedby={undefined}
					onOpenAutoFocus={(event) => event.preventDefault()}
					className="fixed inset-y-12 right-3 z-(--z-dialog) flex w-[min(680px,calc(100vw-24px))] min-h-0 flex-col overflow-hidden rounded-xl border bg-background shadow-xl outline-none"
				>
					<div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
						<Bot className="size-4 text-muted-foreground" />
						<DialogTitle className="flex-1 text-sm">{t("sessionSubagents.title")}</DialogTitle>
						{childSessionId && props.onOpenChildSession ? (
							<Button
								variant="ghost"
								size="icon-sm"
								aria-label={t("sessionSubagents.openChildSession")}
								title={t("sessionSubagents.openChildSession")}
								onClick={() => {
									setPanel((current) => ({ ...current, open: false }));
									props.onOpenChildSession?.(childSessionId);
								}}
							>
								<ExternalLink size={15} />
							</Button>
						) : null}
						<DialogPrimitive.Close asChild>
							<Button variant="ghost" size="icon-sm" aria-label={t("common.close")}>
								<X size={16} />
							</Button>
						</DialogPrimitive.Close>
					</div>
					<div role="tablist" aria-label={t("sessionSubagents.title")} className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-2">
						{props.entries.map((candidate) => (
							<button
								key={candidate.id}
								type="button"
								role="tab"
								aria-selected={candidate.id === entry?.id}
								onClick={() => setPanel({ open: true, selectedId: candidate.id })}
								className={`max-w-48 shrink-0 truncate rounded-md px-3 py-1.5 text-sm ${candidate.id === entry?.id ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-muted"}`}
								title={candidate.description}
							>
								{candidate.type} · {candidate.id.slice(0, 8)}
							</button>
						))}
					</div>
					{entry ? (
						<div className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
							<span className="rounded bg-muted px-1.5 py-0.5">{t(`sessionSubagents.status.${subagentStatusLabelSuffix(status)}`)}</span>
							<span className="min-w-0 flex-1 truncate" title={entry.description}>
								{entry.description}
							</span>
							{entry.tokens != null ? <span>{t("sessionSubagents.detailTokens", { count: entry.tokens.toLocaleString() })}</span> : null}
						</div>
					) : null}
					{childSessionId ? (
						<div className="flex min-h-0 flex-1 flex-col" data-testid="subagent-child-session">
							<SubagentChildPane key={childSessionId} sessionId={childSessionId} />
						</div>
					) : (
						<div className="min-h-0 flex-1 overflow-y-auto p-4">
							<p className="mb-3 text-xs text-muted-foreground">{t("sessionSubagents.noChildTranscript")}</p>
							{entry?.error ? <p className="mb-3 whitespace-pre-wrap text-sm text-danger">{entry.error}</p> : null}
							{entry?.result ? (
								<div className="markdown-body text-sm">
									<MarkdownStream text={entry.result} onOpenExternal={() => undefined} />
								</div>
							) : (
								<p className="text-sm text-muted-foreground">{t("sessionSubagents.empty")}</p>
							)}
						</div>
					)}
				</DialogPrimitive.Content>
			</DialogPortal>
		</Dialog>
	);
}

/** A plugin-owned runner has no desktop RPC handle: show its real history without spawning another writer. */
function SubagentChildPane(props: { sessionId: string }) {
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(props.sessionId));
	if (runtime?.agentId) return <ChatSessionPane sessionId={props.sessionId} focused={false} onFocusPane={() => undefined} />;
	return <ReadOnlyChildPane sessionId={props.sessionId} />;
}

function ReadOnlyChildPane(props: { sessionId: string }) {
	const timeline = useSessionTimelineController({ sessionId: props.sessionId });
	const services = useSessionPaneServices();
	const [metadata, setMetadata] = useState<{ model?: { provider: string; modelId: string }; thinkingLevel?: string }>();
	const [refreshing, setRefreshing] = useState(false);
	const thinkingOption = metadata?.thinkingLevel ? toThinkingPickerLevels([metadata.thinkingLevel])[0] : undefined;
	useEffect(() => {
		let cancelled = false;
		void desktopApi.sessions
			.readRecordMessagePage(props.sessionId, undefined, 1)
			.then((page) => {
				if (!cancelled) setMetadata({ model: page.model, thinkingLevel: page.thinkingLevel });
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [props.sessionId]);
	return (
		<>
			<div className="flex min-h-0 flex-1 flex-col">
				<SessionMessageTimeline
					sessionId={props.sessionId}
					controller={timeline}
					readOnly
					hasProject
					onCreateSession={() => undefined}
					showThinking={services.showThinking}
					validCommandNames={services.validCommandNames}
					validFilePaths={services.validFilePaths}
					onPreviewImage={(image) => services.onPreviewImage(image)}
					onOpenExternal={(url) => {
						void desktopApi.app.openExternal(url).catch((error) => services.showToast(error instanceof Error ? error.message : String(error)));
					}}
					onToast={services.showToast}
				/>
			</div>
			<div className="flex shrink-0 flex-wrap items-center gap-2 border-t px-3 py-2 text-xs text-muted-foreground">
				<span className="min-w-0 flex-1">{t("sessionSubagents.extensionOwned")}</span>
				{metadata?.model ? (
					<span className="inline-flex items-center gap-1" title={metadata.model.provider}>
						<Bot size={13} />
						{metadata.model.modelId}
					</span>
				) : null}
				{metadata?.thinkingLevel ? (
					<span className="inline-flex items-center gap-1">
						<Brain size={13} />
						{thinkingOption?.labelKey ? t(thinkingOption.labelKey) : (thinkingOption?.label ?? metadata.thinkingLevel)}
					</span>
				) : null}
				<Button
					variant="ghost"
					size="icon-xs"
					disabled={refreshing}
					aria-label={t("common.refresh")}
					title={t("common.refresh")}
					onClick={() => {
						setRefreshing(true);
						void timeline
							.reloadFromDisk()
							.catch(() => undefined)
							.finally(() => setRefreshing(false));
					}}
				>
					<RefreshCw size={14} className={refreshing ? "animate-pideck-spin" : ""} />
				</Button>
			</div>
		</>
	);
}
