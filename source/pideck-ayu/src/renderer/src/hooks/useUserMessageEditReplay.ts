import { useSetAtom, useStore } from "jotai";
import { useEffect, useRef } from "react";
import type { MutableRefObject, RefObject } from "react";
import { sessionAttachmentsByIdAtom, sessionDraftByIdAtom, setSessionAttachmentsAtom, setSessionQuotesAtom } from "../atoms";
import type { ImageContent } from "../../../shared/types";
import { hydrateImageContents } from "../../../shared/imageContentSrc";
import { desktopApi } from "../desktopApi";
import { attachmentCopy } from "../i18n/attachmentCopy";
import { showNotice } from "../utils/notice";
import { extractQuoteTokens, pruneUnreferencedQuotes, rehydrateDraftFromMessage } from "../components/session/composer/quoteChip";

/**
 * 「编辑重发 / fork 重放」把用户消息回填到输入框。
 *
 * 消息文本里可能含自包含引用块（`<quoted_context>` / `<referenced_session>` /
 * `<skill>` / `<prompt_template>`）；直接回填会把 XML 原文塞进输入框。这里还原成 chip
 * 形态：quote 重建快照 + `#q<id>` token，其余还原为 mention 文本，由 composer 的
 * 白名单解析重新渲染成 chip（见 rehydrateDraftFromMessage）。
 */
export function useUserMessageEditReplay(args: { setPromptForSession: (sessionId: string, value: string | ((current: string) => string)) => void; pendingComposerCaretRef: MutableRefObject<number | null>; composerRef: RefObject<HTMLElement | null>; currentSessionIdRef: MutableRefObject<string | undefined> }): void {
	const store = useStore();
	const setQuotes = useSetAtom(setSessionQuotesAtom);
	const setImages = useSetAtom(setSessionAttachmentsAtom);
	// setPrompt 每次渲染都是新函数：放 ref 里，避免监听器每次渲染重挂、也避免闭包过期。
	const setPromptRef = useRef(args.setPromptForSession);
	setPromptRef.current = args.setPromptForSession;
	const replayRequest = useRef(0);
	const { pendingComposerCaretRef, composerRef, currentSessionIdRef } = args;

	useEffect(() => {
		let active = true;
		const handler = async (event: Event) => {
			const detail = (event as CustomEvent<{ sessionId?: string; text?: string; images?: ImageContent[] }>).detail;
			if (typeof detail?.text !== "string") return;
			const sessionId = detail.sessionId ?? currentSessionIdRef.current;
			if (!sessionId) return;
			const images = detail.images ?? [];
			if (!Array.isArray(images) || images.some((image) => !image || image.type !== "image" || typeof image.mimeType !== "string")) return;
			const request = ++replayRequest.current;
			const previousDraft = store.get(sessionDraftByIdAtom)[sessionId] ?? "";
			const previousImages = store.get(sessionAttachmentsByIdAtom)[sessionId];
			const hydrated = images.every((image) => typeof image.data === "string" && image.data.length > 0) ? images : await hydrateImageContents(images, (ref) => desktopApi.imagegen.readImageBlob(ref));
			// Late blob reads must not replace a newer replay or user edits, even after changing panes.
			if (!active || replayRequest.current !== request || (store.get(sessionDraftByIdAtom)[sessionId] ?? "") !== previousDraft || store.get(sessionAttachmentsByIdAtom)[sessionId] !== previousImages) return;
			if (hydrated.length !== images.length) {
				showNotice(attachmentCopy("imageReadFailed"), 4000, "error");
				return;
			}
			const { draft, quotes } = rehydrateDraftFromMessage(detail.text);
			if (sessionId && quotes.length > 0) {
				// 与时间线「引用追问」同一登记语义：只保留新草稿仍引用的快照。
				const referencedIds = new Set(extractQuoteTokens(draft).map((occurrence) => occurrence.id));
				setQuotes({
					sessionId,
					value: (current) => ({
						...pruneUnreferencedQuotes(current, referencedIds),
						...Object.fromEntries(quotes.map((snippet) => [snippet.id, snippet])),
					}),
				});
			}
			setPromptRef.current(sessionId, draft);
			setImages({ sessionId, value: hydrated });
			if (sessionId !== currentSessionIdRef.current) return;
			// 光标移至文本末尾，利用 caretRef 机制在渲染后恢复
			pendingComposerCaretRef.current = draft.length;
			requestAnimationFrame(() => {
				if (active && currentSessionIdRef.current === sessionId && store.get(sessionDraftByIdAtom)[sessionId] === draft) composerRef.current?.focus();
			});
		};
		window.addEventListener("user-message-edit", handler);
		return () => {
			active = false;
			replayRequest.current++;
			window.removeEventListener("user-message-edit", handler);
		};
	}, [composerRef, currentSessionIdRef, pendingComposerCaretRef, setQuotes, setImages, store]);
}
