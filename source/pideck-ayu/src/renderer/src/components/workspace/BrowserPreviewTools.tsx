import { useEffect, useRef, useState, type RefObject } from "react";
import { useAtomValue, useStore } from "jotai";
import { Camera, Copy, ExternalLink, FolderOpen } from "lucide-react";
import { currentSessionIdAtom, sessionAttachmentsByIdAtom, setSessionAttachmentsAtom, setSessionDraftAtom } from "../../atoms";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { resolveComposerTargetId } from "../../utils/chatSessionBootstrap";
import { canAppendPreviewImage, isPreviewableArtifact, type BrowserArtifact, type PreviewRect } from "../../utils/browserPreview";
import { evaluatePreviewRead, formatPreviewRegionText, parsePreviewPageStamp, previewPageStampScript, readPreviewRegion, type PreviewPageStamp } from "../../utils/browserRegionText";
import { dataUrlToImageContent } from "../../utils/composerImages";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { BrowserAnnotationEditor } from "./BrowserAnnotationEditor";
import { SessionArtifactList } from "./SessionArtifactList";

type Capture = { dataUrl: string; source: string; url: string; stamp?: PreviewPageStamp; sessionId?: string; projectId?: string };

export function BrowserPreviewTools(props: { projectId?: string; url: string; artifact?: BrowserArtifact; webviewRef: RefObject<WebviewElement | null>; onNavigate: (url: string, artifact?: BrowserArtifact) => void }) {
	const store = useStore();
	const sessionId = useAtomValue(currentSessionIdAtom);
	const targetId = resolveComposerTargetId({ currentSessionId: sessionId, activeProjectId: props.projectId });
	const [capture, setCapture] = useState<Capture | null>(null);
	const [busy, setBusy] = useState(false);
	const sequence = useRef(0);
	const adding = useRef(false);
	const propsRef = useRef(props);
	propsRef.current = props;
	const targetRef = useRef(targetId);
	targetRef.current = targetId;
	useEffect(() => {
		sequence.current += 1;
		setCapture(null);
		setBusy(false);
	}, [props.url, props.projectId]);
	useEffect(
		() => () => {
			sequence.current += 1;
		},
		[],
	);

	const openArtifact = async (path?: string) => {
		const projectId = props.projectId;
		if (!projectId || busy) return;
		const request = ++sequence.current;
		setBusy(true);
		try {
			const paths = path ? [path] : await desktopApi.dialog.pickFiles({ title: t("browserPreview.openArtifact") });
			if (!paths[0] || request !== sequence.current || propsRef.current.projectId !== projectId) return;
			if (!isPreviewableArtifact(paths[0])) throw new Error(t("browserPreview.unsupported"));
			const result = await desktopApi.files.preview(paths[0], { projectId });
			if (request === sequence.current && propsRef.current.projectId === projectId) props.onNavigate(result.url, { path: result.path, projectId });
		} catch (error) {
			showNotice(t("browserPreview.openFailed", { error: error instanceof Error ? error.message : String(error) }), 5000);
		} finally {
			if (request === sequence.current) setBusy(false);
		}
	};
	const takeScreenshot = async () => {
		const view = props.webviewRef.current;
		if (!view || busy) return;
		const request = ++sequence.current;
		const target = targetId;
		const projectId = props.projectId;
		const source = props.artifact?.path ?? props.url;
		setBusy(true);
		try {
			// Tab metadata can change before Chromium consumes its pending navigation.
			// Never label pixels from the previous page with the new artifact's path.
			if (view.isLoading() || view.getURL() !== props.url) return;
			const capturedUrl = view.getURL();
			// Some guest document types do not expose readable DOM; screenshots still work.
			const stamp = await evaluatePreviewRead(view, previewPageStampScript())
				.then(parsePreviewPageStamp)
				.catch(() => undefined);
			const image = await view.capturePage();
			if (request !== sequence.current || target !== targetRef.current || view.getURL() !== capturedUrl || view.isLoading()) return;
			if (image.isEmpty()) throw new Error(t("browserPreview.captureFailed"));
			setCapture({ dataUrl: image.toDataURL(), source, url: capturedUrl, stamp, sessionId: target, projectId });
		} catch {
			if (request === sequence.current) showNotice(t("browserPreview.captureFailed"), 4000);
		} finally {
			if (request === sequence.current) setBusy(false);
		}
	};
	const addScreenshot = async (dataUrl: string, cropped: boolean, area: PreviewRect) => {
		// Capture ownership is fixed before the async native call. Switching a tab or
		// project cannot silently attach its pixels to another conversation.
		if (adding.current || !capture?.sessionId || capture.sessionId !== targetRef.current || capture.projectId !== propsRef.current.projectId) return;
		const request = ++sequence.current;
		adding.current = true;
		setBusy(true);
		try {
			let extracted = "";
			let truncated = false;
			const view = props.webviewRef.current;
			if (capture.stamp && view && view.getURL() === capture.url && !view.isLoading()) {
				try {
					const result = await readPreviewRegion(view, area, capture.stamp);
					if (!result.unavailable) {
						extracted = formatPreviewRegionText(result);
						truncated = result.truncated;
					}
				} catch {
					/* Canvas, PDFs and restricted guest documents retain their screenshot fallback. */
				}
			}
			if (request !== sequence.current || capture.sessionId !== targetRef.current || capture.projectId !== propsRef.current.projectId) return;
			const image = dataUrlToImageContent(dataUrl, "image/png");
			const existing = store.get(sessionAttachmentsByIdAtom)[capture.sessionId] ?? [];
			if (!canAppendPreviewImage(existing, image)) {
				showNotice(t("browserPreview.attachmentLimit"), 4000);
				return;
			}
			store.set(setSessionAttachmentsAtom, { sessionId: capture.sessionId, value: [...existing, image] });
			const description = t(cropped ? "browserPreview.regionPrompt" : "browserPreview.screenshotPrompt", { source: capture.source });
			const extractedNote = extracted ? `${t("browserPreview.regionText")}\n${extracted}${truncated ? `\n${t("browserPreview.textTruncated")}` : ""}` : t("browserPreview.noRegionText");
			const note = `${description}\n\n${extractedNote}`;
			store.set(setSessionDraftAtom, { sessionId: capture.sessionId, value: (draft: string) => (draft ? `${draft}\n\n${note}` : note) });
			setCapture(null);
			showNotice(t("browserPreview.added"), 3500);
		} finally {
			adding.current = false;
			if (request === sequence.current) setBusy(false);
		}
	};
	const external = () => {
		const request = props.artifact ? desktopApi.files.open(props.artifact.path, props.artifact.scope ?? { projectId: props.artifact.projectId }) : desktopApi.app.openExternal(props.url, true);
		void request.catch(() => showNotice(t("browserPreview.externalFailed"), 4000));
	};
	const source = props.artifact?.path ?? props.url;
	return (
		<>
			<div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border/40 px-2 py-1.5">
				<Button size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" onClick={() => void openArtifact()} disabled={!props.projectId || busy} title={!props.projectId ? t("browserPreview.needProject") : t("browserPreview.openArtifact")}>
					<FolderOpen size={14} />
					{t("browserPreview.openArtifact")}
				</Button>
				<Button size="sm" variant="secondary" className="h-7 gap-1.5 px-2 text-xs" onClick={() => void takeScreenshot()} disabled={busy || props.url === "about:blank"} data-testid="browser-capture">
					<Camera size={14} />
					{busy ? t("browserPreview.working") : t("browserPreview.capture")}
				</Button>
				<Button size="icon-sm" variant="ghost" className="ml-auto" onClick={external} disabled={props.url === "about:blank"} title={t("browserPreview.external")} aria-label={t("browserPreview.external")}>
					<ExternalLink size={14} />
				</Button>
			</div>
			<SessionArtifactList projectId={props.projectId} onOpen={(path) => void openArtifact(path)} />
			{props.artifact && (
				<div className="flex shrink-0 items-center gap-1 border-b border-border/30 px-2 py-1.5">
					<span className="min-w-0 flex-1 break-all font-mono text-[11px] text-muted-foreground" title={source}>
						{source}
					</span>
					<Button
						size="icon-sm"
						variant="ghost"
						aria-label={t("browserPreview.copyPath")}
						title={t("browserPreview.copyPath")}
						onClick={() => {
							void navigator.clipboard.writeText(source).then(
								() => showNotice(t("browserPreview.pathCopied"), 2000),
								() => showNotice(t("browserPreview.copyFailed"), 4000),
							);
						}}
					>
						<Copy size={13} />
					</Button>
				</div>
			)}
			{capture && (
				<BrowserAnnotationEditor
					dataUrl={capture.dataUrl}
					source={capture.source}
					busy={busy}
					canAdd={Boolean(capture.sessionId && capture.sessionId === targetId && capture.projectId === props.projectId)}
					onAdd={addScreenshot}
					onClose={() => {
						sequence.current += 1;
						setCapture(null);
						setBusy(false);
					}}
				/>
			)}
		</>
	);
}
