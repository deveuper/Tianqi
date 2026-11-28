import { useRef, useState } from "react";
import { Copy, Download, X } from "lucide-react";
import type { ImageContent } from "../../../../shared/types";
import { imageContentSrc, loadImageBase64 } from "../../../../shared/imageContentSrc";
import { t } from "../../i18n";
import { attachmentCopy } from "../../i18n/attachmentCopy";
import { writeClipboardImage } from "../../utils/clipboard";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { Dialog, DialogContent, DialogTitle } from "../ui-shadcn/dialog";

const imageExtensions: Record<string, string> = {
	"image/png": "png",
	"image/jpeg": "jpg",
	"image/webp": "webp",
	"image/gif": "gif",
	"image/avif": "avif",
	"image/bmp": "bmp",
	"image/svg+xml": "svg",
};

export function ImagePreviewModal(props: { image: ImageContent; onClose: () => void }) {
	const [busy, setBusy] = useState(false);
	const inFlight = useRef(false);
	const returnFocus = useRef(document.activeElement instanceof HTMLElement ? document.activeElement : null);
	const src = imageContentSrc(props.image);
	const act = async (action: "copy" | "save") => {
		if (inFlight.current) return;
		inFlight.current = true;
		setBusy(true);
		try {
			const payload = await loadImageBase64(props.image, (ref) => window.piDesktop.imagegen.readImageBlob(ref));
			if (!payload) throw new Error("Image bytes unavailable");
			const mimeType = payload.mimeType.startsWith("image/") ? payload.mimeType : "image/png";
			const dataUrl = `data:${mimeType};base64,${payload.data}`;
			if (action === "copy") {
				if (!(await writeClipboardImage(dataUrl))) throw new Error("Image clipboard refused");
				showNotice(t("common.copied"));
			} else {
				const link = document.createElement("a");
				link.href = dataUrl;
				link.download = `Pi-DeveAgent-image-${Date.now()}.${imageExtensions[mimeType] ?? "png"}`;
				link.click();
			}
		} catch {
			showNotice(action === "copy" ? t("imagegen.copyFailed") : attachmentCopy("imageSaveFailed"), 2000, "error");
		} finally {
			inFlight.current = false;
			setBusy(false);
		}
	};
	if (!src) return null;
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open) props.onClose();
			}}
		>
			<DialogContent
				showCloseButton={false}
				aria-describedby={undefined}
				onCloseAutoFocus={(event) => {
					if (!returnFocus.current?.isConnected) return;
					event.preventDefault();
					returnFocus.current.focus();
				}}
				className="max-h-[calc(100vh-2rem)] gap-3 overflow-hidden p-3 sm:max-w-[min(1100px,calc(100vw-2rem))]"
			>
				<DialogTitle className="sr-only">{t("app.imagePreviewAlt")}</DialogTitle>
				<div className="flex justify-end gap-2">
					<Button type="button" variant="outline" size="icon-sm" disabled={busy} onClick={() => act("copy")} aria-label={t("imagegen.copy")} title={t("imagegen.copy")}>
						<Copy size={16} />
					</Button>
					<Button type="button" variant="outline" size="icon-sm" disabled={busy} onClick={() => act("save")} aria-label={t("imagegen.save")} title={t("imagegen.save")}>
						<Download size={16} />
					</Button>
					<Button type="button" variant="ghost" size="icon-sm" onClick={props.onClose} aria-label={t("app.imagePreviewClose")} title={t("app.imagePreviewClose")}>
						<X size={18} />
					</Button>
				</div>
				<img src={src} alt={t("app.imagePreviewAlt")} className="mx-auto max-h-[calc(100vh-7rem)] min-h-0 max-w-full rounded-md object-contain" />
			</DialogContent>
		</Dialog>
	);
}
