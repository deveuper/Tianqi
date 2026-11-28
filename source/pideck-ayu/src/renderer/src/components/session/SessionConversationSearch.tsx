import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAtom } from "jotai";
import { SESSION_CONVERSATION_QUERY_LIMIT, type SessionConversationExcerpt, type SessionConversationSearchContext, type SessionConversationSearchResult } from "../../../../shared/types/sessionConversationSearch";
import { desktopApi } from "../../desktopApi";
import { pendingConversationSearchHitAtom } from "../../atoms/session-atoms";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui-shadcn/button";
import { Input } from "../ui-shadcn/input";

function Excerpt({ excerpt }: { excerpt: SessionConversationExcerpt }) {
	return (
		<>
			{excerpt.before}
			{excerpt.match && <mark className="rounded-sm bg-primary/20 text-foreground">{excerpt.match}</mark>}
			{excerpt.after}
		</>
	);
}

type SearchState = { query: string; result?: SessionConversationSearchResult };
type ContextState = { query: string; entryId: string; result: SessionConversationSearchContext | null };

export function SessionConversationSearch({ sessionId, shortcutEnabled }: { sessionId: string; shortcutEnabled: boolean }) {
	const [open, setOpen] = useState(false);
	const [input, setInput] = useState("");
	const [search, setSearch] = useState<SearchState>();
	const [activeIndex, setActiveIndex] = useState<number>();
	const [selectedEntryId, setSelectedEntryId] = useState<string>();
	const [pendingHit, setPendingHit] = useAtom(pendingConversationSearchHitAtom);
	const [context, setContext] = useState<ContextState>();
	const query = input.trim();
	const result = search?.query === query ? search.result : undefined;
	const hits = result?.hits;
	const activeId = selectedEntryId ?? (activeIndex === undefined ? undefined : hits?.[activeIndex]?.entryId);
	const activeContext = activeId && context?.entryId === activeId && context.query === query ? context : undefined;
	const rootRef = useRef<HTMLDivElement>(null);
	const triggerRef = useRef<HTMLButtonElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);
	const contextRef = useRef<HTMLDivElement>(null);
	const restoreFocusRef = useRef(false);
	const close = useCallback(() => {
		restoreFocusRef.current = true;
		setOpen(false);
		setInput("");
		setSearch(undefined);
		setActiveIndex(undefined);
		setSelectedEntryId(undefined);
		setContext(undefined);
	}, []);
	const returnToConversation = useCallback(() => {
		setActiveIndex(undefined);
		setSelectedEntryId(undefined);
		inputRef.current?.focus();
	}, []);

	useEffect(() => {
		if (!shortcutEnabled || pendingHit?.sessionId !== sessionId) return;
		setInput(pendingHit.query);
		setActiveIndex(undefined);
		setSelectedEntryId(pendingHit.entryId);
		setOpen(true);
		inputRef.current?.focus();
		setPendingHit(undefined);
	}, [pendingHit, sessionId, setPendingHit, shortcutEnabled]);

	useLayoutEffect(() => {
		if (open) {
			inputRef.current?.focus();
		} else if (restoreFocusRef.current) {
			restoreFocusRef.current = false;
			triggerRef.current?.focus();
		}
	}, [open]);

	useEffect(() => {
		if (!query || !open) return;
		let cancelled = false;
		const timer = window.setTimeout(() => {
			void desktopApi.sessions.searchConversationText(sessionId, query).then(
				(result) => {
					if (!cancelled) setSearch({ query, result });
				},
				() => {
					if (!cancelled) setSearch({ query });
				},
			);
		}, 180);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [open, query, sessionId]);

	useEffect(() => {
		if (!activeId || !open) return;
		let cancelled = false;
		void desktopApi.sessions.readConversationSearchContext(sessionId, activeId, query).then(
			(result) => {
				if (!cancelled) setContext({ query, entryId: activeId, result });
			},
			() => {
				if (!cancelled) setContext({ query, entryId: activeId, result: null });
			},
		);
		return () => {
			cancelled = true;
		};
	}, [activeId, open, query, sessionId]);

	useLayoutEffect(() => {
		const viewport = contextRef.current;
		const selected = viewport?.querySelector<HTMLElement>('[data-search-match="true"]');
		if (!viewport || !selected) return;
		viewport.scrollTop += selected.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 16;
	}, [activeContext]);

	useEffect(() => {
		if (!shortcutEnabled) return;
		const handleKey = (event: KeyboardEvent) => {
			if (event.isComposing || event.repeat || event.defaultPrevented) return;
			const mac = navigator.platform.startsWith("Mac");
			if (event.key.toLowerCase() === "f" && event.shiftKey && !event.altKey && (mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
				if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
				event.preventDefault();
				setOpen(true);
				inputRef.current?.focus();
			}
			if (event.key === "Escape" && open && rootRef.current?.contains(document.activeElement)) {
				event.preventDefault();
				if (activeId !== undefined) returnToConversation();
				else close();
			}
		};
		window.addEventListener("keydown", handleKey);
		return () => window.removeEventListener("keydown", handleKey);
	}, [activeId, close, open, returnToConversation, shortcutEnabled]);

	function move(step: number) {
		if (!hits?.length) return;
		const selectedIndex = selectedEntryId ? hits.findIndex((hit) => hit.entryId === selectedEntryId) : -1;
		setSelectedEntryId(undefined);
		setActiveIndex((index) => ((index ?? (selectedIndex >= 0 ? selectedIndex : step > 0 ? -1 : 0)) + step + hits.length) % hits.length);
	}

	return (
		<div ref={rootRef} className={cn("absolute inset-0 z-[25] flex min-h-0 flex-col items-end", activeId ? "pointer-events-auto bg-bg-panel" : "pointer-events-none")}>
			{open ? (
				<section role="search" aria-label={t("timeline.findHistory")} className="pointer-events-auto m-2 w-[min(28rem,calc(100%-1rem))] min-w-0 shrink-0 rounded-lg border border-border bg-bg-panel p-2 shadow-lg">
					<div className="flex min-w-0 items-center gap-1.5">
						<Input
							ref={inputRef}
							type="search"
							aria-label={t("timeline.findHistory")}
							placeholder={t("timeline.findPlaceholder")}
							autoComplete="off"
							spellCheck={false}
							value={input}
							maxLength={SESSION_CONVERSATION_QUERY_LIMIT}
							onChange={(event) => {
								const value = event.target.value;
								setInput(value);
								if (value.trim() === query) return;
								setSearch(undefined);
								setActiveIndex(undefined);
								setSelectedEntryId(undefined);
								setContext(undefined);
							}}
							onKeyDown={(event) => {
								if (event.nativeEvent.isComposing || event.key !== "Enter") return;
								event.preventDefault();
								move(event.shiftKey ? -1 : 1);
							}}
							className="h-8 min-w-0 flex-1 text-sm"
						/>
						<Button type="button" variant="ghost" size="icon-sm" aria-label={t("timeline.findPrevious")} title={t("timeline.findPrevious")} disabled={!hits?.length} onClick={() => move(-1)}>
							<ChevronUp className="size-4" />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" aria-label={t("timeline.findNext")} title={t("timeline.findNext")} disabled={!hits?.length} onClick={() => move(1)}>
							<ChevronDown className="size-4" />
						</Button>
						<Button type="button" variant="ghost" size="icon-sm" aria-label={t("common.close")} title={t("common.close")} onClick={close}>
							<X className="size-4" />
						</Button>
					</div>
					{query && (
						<p role="status" className="mt-1.5 px-1 text-xs text-muted-foreground">
							{search?.query !== query ? t("timeline.findSearching") : !result ? t("timeline.findFailed") : result.hits.length > 0 ? t("timeline.findCount", { count: result.hits.length }) : result.partial ? t("timeline.findNoLimitedHits") : t("timeline.findNoHits")}
							{activeIndex !== undefined && hits?.length ? ` · ${activeIndex + 1}/${hits.length}` : ""}
						</p>
					)}
					{result?.partial && <p className="mt-1 px-1 text-xs text-muted-foreground">{t("timeline.findLimit")}</p>}
					{!activeId && hits && hits.length > 0 && (
						<ul className="mt-1.5 max-h-52 overflow-y-auto">
							{hits.map((hit, index) => (
								<li key={hit.entryId}>
									<button type="button" className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted focus-visible:outline-2" onClick={() => setActiveIndex(index)}>
										<span className="shrink-0 text-xs text-muted-foreground">{t(hit.role === "user" ? "timeline.findRoleUser" : "timeline.findRoleAssistant")}</span>
										<span className="min-w-0 wrap-anywhere">
											<Excerpt excerpt={hit.excerpt} />
										</span>
									</button>
								</li>
							))}
						</ul>
					)}
				</section>
			) : (
				<Button ref={triggerRef} type="button" variant="ghost" size="icon-sm" className="pointer-events-auto m-2 bg-bg-panel text-muted-foreground" onClick={() => setOpen(true)} aria-label={t("timeline.findOpen")} title={`${t("timeline.findOpen")} (${navigator.platform.startsWith("Mac") ? "⌘⇧F" : "Ctrl+Shift+F"})`}>
					<Search className="size-4" />
				</Button>
			)}
			{activeId && (
				<section aria-label={t("timeline.findContext")} className="pointer-events-auto flex min-h-0 w-full flex-1 flex-col border-t border-border bg-bg-panel">
					<header className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
						<h2 className="text-sm font-medium">{t("timeline.findContext")}</h2>
						<Button type="button" variant="ghost" size="sm" onClick={returnToConversation}>
							{t("timeline.findReturn")}
						</Button>
					</header>
					<div ref={contextRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
						{!activeContext && (
							<p role="status" className="text-sm text-muted-foreground">
								{t("timeline.loadingMore")}
							</p>
						)}
						{activeContext && !activeContext.result && (
							<p role="status" className="text-sm text-muted-foreground">
								{t("timeline.findContextUnavailable")}
							</p>
						)}
						{activeContext?.result?.messages.map((row) => (
							<article key={row.entryId} data-search-match={row.entryId === activeId} className={cn("mx-auto mb-2 max-w-3xl rounded-md border border-transparent px-3 py-2", row.entryId === activeId && "border-border bg-muted/30")}>
								<div className="mb-1 text-xs font-medium text-muted-foreground">{t(row.role === "user" ? "timeline.findRoleUser" : "timeline.findRoleAssistant")}</div>
								<div className="whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed">
									<Excerpt excerpt={row.excerpt} />
								</div>
							</article>
						))}
					</div>
				</section>
			)}
		</div>
	);
}
