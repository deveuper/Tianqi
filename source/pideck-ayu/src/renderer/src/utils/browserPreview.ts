import type { ImageContent, ProjectFileAccessScope } from "../../../shared/types";
import { MAX_COMPOSER_DROP_FILES, MAX_COMPOSER_DROP_IMAGE_BYTES } from "./composerDrop";

export type PreviewPoint = { x: number; y: number };
export type PreviewSize = { width: number; height: number };
export type PreviewRect = PreviewPoint & PreviewSize;
export type BrowserArtifact = { path: string; projectId: string; scope?: ProjectFileAccessScope };

/** Editable source files stay in the editor; rendered artifacts share the browser drawer. */
export function isPreviewableArtifact(path: string): boolean {
	return /\.(?:html?|png|jpe?g|gif|webp|svg|avif|bmp|ico|mp4|webm|mov|m4v|ogv|mp3|wav|ogg|m4a|aac|flac|pdf|csv|tsv)$/i.test(path);
}

export function normalizeBrowserAddress(value: string): string | null {
	const trimmed = value.trim();
	if (!trimmed || /[\u0000-\u001f]/.test(trimmed)) return null;
	if (trimmed === "about:blank") return trimmed;
	const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(trimmed);
	const candidate = local ? `http://${trimmed}` : /^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`;
	try {
		const url = new URL(candidate);
		return ["http:", "https:"].includes(url.protocol) && !url.username && !url.password ? url.href : null;
	} catch {
		return null;
	}
}

export function capturePoint(point: PreviewPoint, bounds: PreviewRect | { left: number; top: number; width: number; height: number }, size: PreviewSize): PreviewPoint {
	const left = "left" in bounds ? bounds.left : bounds.x;
	const top = "top" in bounds ? bounds.top : bounds.y;
	return { x: Math.max(0, Math.min(size.width, ((point.x - left) / Math.max(1, bounds.width)) * size.width)), y: Math.max(0, Math.min(size.height, ((point.y - top) / Math.max(1, bounds.height)) * size.height)) };
}

export function selectionRect(start: PreviewPoint, end: PreviewPoint, size: PreviewSize): PreviewRect | null {
	const x = Math.max(0, Math.min(size.width, Math.min(start.x, end.x)));
	const y = Math.max(0, Math.min(size.height, Math.min(start.y, end.y)));
	const width = Math.min(size.width, Math.max(start.x, end.x)) - x;
	const height = Math.min(size.height, Math.max(start.y, end.y)) - y;
	return width >= 4 && height >= 4 ? { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) } : null;
}

export function canAppendPreviewImage(current: readonly ImageContent[], image: ImageContent): boolean {
	const bytes = (item: ImageContent) => Math.ceil(((item.data?.length ?? 0) * 3) / 4);
	return current.length < MAX_COMPOSER_DROP_FILES && current.reduce((sum, item) => sum + bytes(item), 0) + bytes(image) <= MAX_COMPOSER_DROP_IMAGE_BYTES;
}
