import type { ImageContent } from "../../../shared/types";
import { SESSION_TAB_DRAG_MIME } from "./sessionSplitEdge";

export const MAX_COMPOSER_DROP_FILES = 32;
export const MAX_COMPOSER_DROP_TEXT = 64 * 1024;
export const MAX_COMPOSER_DROP_IMAGE_BYTES = 20 * 1024 * 1024;

export class ComposerDropLimitError extends Error {}
export class ComposerDropImageBudgetError extends Error {}

export type ComposerDropReference = { path: string; isDirectory: boolean };
export type ComposerDropContent = { images: File[]; references: ComposerDropReference[]; text: string };
type DropImageOptions = { processImage: (file: File) => Promise<ImageContent>; isCurrent: () => boolean; onImage: (image: ImageContent, file: File, index: number) => void; onError: (error: unknown, file?: File, index?: number) => void };
type DropImageObserver = Pick<DropImageOptions, "onImage" | "onError">;
export type ComposerDropImageQueue = ((files: File[], observer?: DropImageObserver) => Promise<void>) & { hasPending: () => boolean; invalidate: () => void };

/** The whole input card accepts drops; events consumed by TipTap or session-tab dragging keep their existing owner. */
export function forwardUnhandledComposerDrag<T extends { defaultPrevented: boolean; dataTransfer: Pick<DataTransfer, "types"> }>(event: T, handle: (event: T) => void): void {
	if (event.defaultPrevented || event.dataTransfer.types.includes(SESSION_TAB_DRAG_MIME)) return;
	handle(event);
}

/** Decode URI paths only; a native filename containing literal %20 must remain unchanged. */
function localDropPath(raw: string): string | null {
	let value = raw.trim();
	if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
	if (!value || value.length > 32_768 || /[\u0000-\u001f]/.test(value)) return null;
	if (/^file:/i.test(value)) {
		try {
			const url = new URL(value);
			if (url.protocol !== "file:" || url.search || url.hash) return null;
			value = decodeURIComponent(url.pathname);
			if (/[\u0000-\u001f]/.test(value)) return null;
			if (url.hostname && url.hostname !== "localhost") return `\\\\${url.hostname}${value.replaceAll("/", "\\")}`;
			if (/^\/[a-z]:\//i.test(value)) return value.slice(1).replaceAll("/", "\\");
		} catch {
			return null;
		}
	}
	return /^(?:[a-z]:[\\/]|\\\\[^\\/]+[\\/][^\\/]+|\/[^/])/i.test(value) ? value : null;
}

function pathKey(path: string): string {
	return /^[a-z]:[\\/]|^\\\\/i.test(path)
		? path
				.replaceAll("/", "\\")
				.replace(/[\\/]+$/, "")
				.toLowerCase()
		: path.replace(/\/+$/, "");
}

/** Read transfer metadata synchronously before the browser clears it; never read directory contents or fetch URLs. */
export function collectComposerDrop(data: Pick<DataTransfer, "files" | "items" | "getData">, getPathForFile: (file: File) => string): ComposerDropContent {
	const files = Array.from(data.files);
	const uriList = data.getData("text/uri-list");
	const plainText = data.getData("text/plain");
	if (files.length > MAX_COMPOSER_DROP_FILES || new TextEncoder().encode(uriList).byteLength > MAX_COMPOSER_DROP_TEXT || new TextEncoder().encode(plainText).byteLength > MAX_COMPOSER_DROP_TEXT) throw new ComposerDropLimitError();
	const references: ComposerDropReference[] = [];
	const images: File[] = [];
	const seen = new Set<string>();
	const addReference = (path: string, isDirectory = /[\\/]$/.test(path)) => {
		const key = pathKey(path);
		if (seen.has(key)) return;
		seen.add(key);
		references.push({ path, isDirectory });
		if (references.length + images.length > MAX_COMPOSER_DROP_FILES) throw new ComposerDropLimitError();
	};
	const fileItems = Array.from(data.items).filter((item) => item.kind === "file");
	for (const [index, file] of files.entries()) {
		let path = "";
		let isDirectory = false;
		try {
			path = getPathForFile(file);
		} catch {
			// Browser-created image blobs have no native path and still support image attachment.
		}
		try {
			isDirectory = fileItems[index]?.webkitGetAsEntry?.()?.isDirectory === true;
		} catch {
			// Some sources expose File objects without filesystem entry metadata.
		}
		if (path && seen.has(pathKey(path))) continue;
		if (!isDirectory && file.type.startsWith("image/")) {
			images.push(file);
			if (path) seen.add(pathKey(path));
		} else if (path) {
			addReference(path, isDirectory || /[\\/]$/.test(path));
		}
	}
	const uriText: string[] = [];
	for (const line of uriList
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("#"))) {
		const path = localDropPath(line);
		if (path) addReference(path);
		else uriText.push(line);
	}
	let text = plainText;
	const plainLines = plainText.split(/\r?\n/).filter((line) => line.trim());
	const plainPaths = plainLines.map(localDropPath);
	// Only an entire path payload becomes references. Instructions containing paths stay editable text.
	if (plainPaths.length && plainPaths.every((path) => path !== null)) {
		for (const path of plainPaths) addReference(path);
		text = "";
	}
	const extraUris = uriText.filter((uri) => !text.includes(uri));
	if (extraUris.length) text = [text, extraUris.join("\n")].filter(Boolean).join("\n");
	if (new TextEncoder().encode(text).byteLength > MAX_COMPOSER_DROP_TEXT) throw new ComposerDropLimitError();
	return { images, references, text };
}

/** Sequential image decoding is bounded by the caller; stale session/unmount completions are discarded. */
export async function processComposerDropImages(files: File[], options: DropImageOptions): Promise<void> {
	for (const [index, file] of files.entries()) {
		if (!options.isCurrent()) return;
		try {
			const image = await options.processImage(file);
			if (!options.isCurrent()) return;
			options.onImage(image, file, index);
		} catch (error) {
			if (!options.isCurrent()) return;
			options.onError(error, file, index);
		}
	}
}

/** Bound retained image bytes without allocating another copy of their base64 payload. */
export function composerImageBytes(image: ImageContent): number {
	const data = image.data ?? "";
	return Math.max(0, Math.floor((data.length * 3) / 4) - (data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0));
}

/** Reserve the entire batch synchronously so repeated drops cannot bypass the pending-image budget. */
export function createComposerDropImageQueue(options: DropImageOptions & { getImages: () => readonly ImageContent[]; onPendingChange?: (pending: boolean) => void }): ComposerDropImageQueue {
	let pendingBytes = 0;
	let pendingFiles = 0;
	let pendingBatches = 0;
	let generation = 0;
	let queue = Promise.resolve();
	const enqueue = (files: File[], observer: DropImageObserver = options): Promise<void> => {
		if (!files.length || !options.isCurrent()) return Promise.resolve();
		const batchBytes = files.reduce((sum, file) => sum + file.size, 0);
		const currentImages = options.getImages();
		if (currentImages.length + pendingFiles + files.length > MAX_COMPOSER_DROP_FILES || currentImages.reduce((sum, image) => sum + composerImageBytes(image), 0) + pendingBytes + batchBytes > MAX_COMPOSER_DROP_IMAGE_BYTES) {
			observer.onError(new ComposerDropImageBudgetError());
			return Promise.resolve();
		}
		pendingBytes += batchBytes;
		pendingFiles += files.length;
		pendingBatches++;
		options.onPendingChange?.(true);
		const acceptedGeneration = generation;
		let remainingBytes = batchBytes;
		let remainingFiles = files.length;
		const task = queue.then(async () => {
			try {
				await processComposerDropImages(files, {
					...options,
					onError: observer.onError,
					isCurrent: () => options.isCurrent() && acceptedGeneration === generation,
					processImage: async (file) => {
						try {
							return await options.processImage(file);
						} finally {
							pendingBytes -= file.size;
							remainingBytes -= file.size;
							pendingFiles--;
							remainingFiles--;
						}
					},
					onImage: (image, file, index) => {
						const existing = options.getImages();
						// PNG conversion may grow even after resizing. Check actual output before retaining it.
						if (existing.length + pendingFiles + 1 > MAX_COMPOSER_DROP_FILES || existing.reduce((sum, item) => sum + composerImageBytes(item), 0) + pendingBytes + composerImageBytes(image) > MAX_COMPOSER_DROP_IMAGE_BYTES) throw new ComposerDropImageBudgetError();
						observer.onImage(image, file, index);
					},
				});
			} finally {
				// A session switch/unmount can stop before reading the rest of the reserved batch.
				pendingBytes -= remainingBytes;
				pendingFiles -= remainingFiles;
				if (acceptedGeneration === generation) {
					pendingBatches--;
					options.onPendingChange?.(pendingBatches > 0);
				}
			}
		});
		queue = task.catch(() => undefined);
		return task;
	};
	return Object.assign(enqueue, {
		hasPending: () => pendingBatches > 0,
		invalidate: () => {
			generation++;
			pendingBatches = 0;
			options.onPendingChange?.(false);
		},
	});
}
