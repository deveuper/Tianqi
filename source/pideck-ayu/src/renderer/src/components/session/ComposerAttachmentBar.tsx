import { FileText, FileVideo, Folder, RefreshCw, X } from "lucide-react";
import type { RefObject } from "react";
import type { ImageContent } from "../../../../shared/types";
import { imageContentSrc } from "../../../../shared/imageContentSrc";
import { formatBytes } from "../../../../shared/formatBytes";
import type { PastedTextFile } from "../../atoms";
import { t } from "../../i18n";
import { attachmentCopy } from "../../i18n/attachmentCopy";
import type { ComposerImageAttachment } from "../../utils/composerImageReferences";
import { focusComposer, getComposerCaretOffset } from "./composer/caretCoords";
import { isDirectoryFileChip, type ComposerChip } from "./composer/chips";
import { Button } from "../ui-shadcn/button";

export function ComposerAttachmentBar(props: {
	editorRef: RefObject<HTMLDivElement | null>;
	images: ImageContent[];
	imageNumbers?: string[];
	onPreview: (image: ImageContent) => void;
	onRemove: (index: number) => void;
	onReplace?: (index: number) => void;
	onClear: () => void;
	pasteFiles?: PastedTextFile[];
	onRemovePasteFile?: (index: number) => void;
	onClearPasteFiles?: () => void;
	fileReferences?: ComposerChip[];
	onRemoveFileReference?: (raw: string) => void;
	onReplaceFileReference?: (raw: string) => void;
	onClearFileReferences?: () => void;
}) {
	if (!props.images.length && !props.pasteFiles?.length && !props.fileReferences?.length) return null;
	const removeAttachment = (button: HTMLButtonElement, remove: () => void) => {
		const ownerDocument = button.ownerDocument;
		const hadFocus = ownerDocument.activeElement === button;
		const editor = props.editorRef.current;
		remove();
		// Transfer focus before React removes the button, provided focus and the editor still belong to this action.
		if (!hadFocus || ownerDocument.activeElement !== button || !editor || props.editorRef.current !== editor) return;
		// The native caret can be newer than ProseMirror's selection when the button was just focused.
		getComposerCaretOffset(editor);
		focusComposer(editor);
	};
	const actions = "size-5 shrink-0 rounded-full bg-card/95 p-0 text-foreground shadow-sm hover:bg-muted";
	return (
		<div className="image-preview-area flex max-h-none w-full min-w-0 flex-nowrap items-center gap-2 overflow-x-auto overflow-y-hidden overscroll-x-contain rounded-lg border border-border bg-muted px-2.5 py-2" role="group" aria-label={attachmentCopy("attachments")} data-testid="composer-attachment-strip" data-overflow={props.images.length > 6}>
			{props.images.map((image: ComposerImageAttachment, index) => {
				const src = imageContentSrc(image);
				if (!src) return null;
				return (
					<div key={image.composerReference?.id ?? index} className="image-preview-item group relative size-20 shrink-0 overflow-hidden rounded-md border border-border" data-testid="composer-image-attachment" data-image-number={image.composerReference?.number ?? index + 1}>
						<button type="button" className="block size-full cursor-pointer" onClick={() => props.onPreview(image)} aria-label={t("app.imageAlt", { index: image.composerReference?.number ?? index + 1 })}>
							<img src={src} alt={t("app.imageAlt", { index: image.composerReference?.number ?? index + 1 })} className="size-full object-cover" />
						</button>
						{props.imageNumbers?.[index] ? <span className="absolute bottom-1 left-1 rounded-full bg-card/95 px-1 text-sm leading-5 text-foreground shadow-sm" data-testid="composer-image-number">{props.imageNumbers[index]}</span> : null}
						<div className="absolute right-1 top-1 flex items-center gap-0.5">
							{props.onReplace ? <Button variant="ghost" size="icon" className={actions} aria-label={attachmentCopy("replaceImage")} title={attachmentCopy("replaceImage")} onClick={() => props.onReplace?.(index)}><RefreshCw size={11} aria-hidden="true" /></Button> : null}
							<Button variant="ghost" size="icon" className={`image-remove-btn static opacity-100 ${actions}`} aria-label={t("app.imageRemove")} title={t("app.imageRemove")} onClick={(event) => removeAttachment(event.currentTarget, () => props.onRemove(index))}><X size={12} strokeWidth={2.4} aria-hidden="true" /></Button>
						</div>
					</div>
				);
			})}
			{props.fileReferences?.map((file) => {
				const Icon = isDirectoryFileChip(file.raw) ? Folder : /\.(?:mp4|webm|mov|mkv|avi)"?$/i.test(file.raw) ? FileVideo : FileText;
				return (
					<div key={file.raw} className="flex h-9 max-w-64 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-xs text-foreground" title={file.raw} data-testid="composer-file-reference">
						<Icon size={14} className="shrink-0" aria-hidden="true" /><span className="min-w-0 truncate">{file.label}</span>
						{props.onReplaceFileReference ? <Button variant="ghost" size="icon" className={actions} aria-label={attachmentCopy("replaceFile")} title={attachmentCopy("replaceFile")} onClick={() => props.onReplaceFileReference?.(file.raw)}><RefreshCw size={11} aria-hidden="true" /></Button> : null}
						<Button variant="ghost" size="icon" className={actions} aria-label={attachmentCopy("removeFile")} title={attachmentCopy("removeFile")} onClick={(event) => removeAttachment(event.currentTarget, () => props.onRemoveFileReference?.(file.raw))}><X size={12} aria-hidden="true" /></Button>
					</div>
				);
			})}
			{props.pasteFiles?.map((file, index) => (
				<div key={file.id} className="paste-file-chip flex h-9 max-w-64 shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-2 text-xs text-foreground" title={file.path}>
					<FileText size={14} className="shrink-0" aria-hidden="true" /><span className="paste-file-chip-name min-w-0 truncate">{file.fileName}</span><span className="paste-file-chip-size shrink-0 text-text-tertiary">{formatBytes(file.bytes)}</span>
					<Button variant="ghost" size="icon" className={`image-remove-btn paste-file-remove-btn static opacity-100 ${actions}`} aria-label={t("app.pasteFileRemove")} title={t("app.pasteFileRemove")} onClick={(event) => removeAttachment(event.currentTarget, () => props.onRemovePasteFile?.(index))}><X size={12} aria-hidden="true" /></Button>
				</div>
			))}
			<Button variant="secondary" size="sm" className="image-clear-btn shrink-0 self-center" onClick={(event) => removeAttachment(event.currentTarget, () => {
				props.onClear();
				props.onClearPasteFiles?.();
				props.onClearFileReferences?.();
			})}>{t("app.clearImages")}</Button>
		</div>
	);
}
