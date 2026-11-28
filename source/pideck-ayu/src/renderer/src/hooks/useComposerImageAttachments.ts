import { useEffect, useRef, useState, type MutableRefObject } from "react";
import { useStore } from "jotai";
import type { ImageContent } from "../../../shared/types";
import { sessionAttachmentsByIdAtom, sessionDraftByIdAtom, sessionImageNumberByIdAtom, setSessionAttachmentsAtom } from "../atoms";
import { desktopApi } from "../desktopApi";
import { attachmentCopy } from "../i18n/attachmentCopy";
import { composerImageNumber, composerImageNumberLabel, composerImageReferenceLabels, composerImageToken, removeComposerImageTokens, type ComposerImageAttachment } from "../utils/composerImageReferences";
import { composerImageBytes, ComposerDropImageBudgetError, MAX_COMPOSER_DROP_IMAGE_BYTES } from "../utils/composerDrop";
import { COMPOSER_IMAGE_MAX_BYTES, dataUrlToFile, imageMimeTypeFromPath, isImageFilePath, processComposerImageFile } from "../utils/composerImages";
import { getComposerCaretOffset } from "../components/session/composer/caretCoords";
import type { ComposerCaretRequest } from "../components/session/composer/types";
import { useComposerDropImages } from "./useComposerDropImages";
import { resolveVoiceTranscriptionInsertion, type VoiceTranscriptionTarget } from "../utils/voiceTranscriptionInsert";

type Options = {
	sessionId: string;
	images: ImageContent[];
	numbering: boolean;
	references: boolean;
	editorRef: MutableRefObject<HTMLDivElement | null>;
	caretRef: MutableRefObject<ComposerCaretRequest | null>;
	liveDraftRef: MutableRefObject<{ sessionId: string; value: string }>;
	cursor: number;
	setCursor: (cursor: number) => void;
	setDraft: (sessionId: string, value: string) => void;
	onError: (error: unknown) => void;
};
type Scope = { sessionId: string; nextNumber: number; active: boolean; pending: Map<string, ComposerImageAttachment>; replacements: Set<symbol>; generation: number };

/** Owns identity and pending references; the existing bounded image queue still owns decoding. */
export function useComposerImageAttachments(options: Options) {
	const store = useStore();
	const callbacks = useRef(options);
	callbacks.current = options;
	const [, refresh] = useState(0);
	const scopeRef = useRef<Scope>({ sessionId: options.sessionId, nextNumber: 0, active: true, pending: new Map(), replacements: new Set(), generation: 0 });
	if (scopeRef.current.sessionId !== options.sessionId) scopeRef.current = { sessionId: options.sessionId, nextNumber: 0, active: true, pending: new Map(), replacements: new Set(), generation: 0 };
	const scope = scopeRef.current;
	const images = (): ComposerImageAttachment[] => store.get(sessionAttachmentsByIdAtom)[scope.sessionId] ?? [];
	const draft = () => (callbacks.current.liveDraftRef.current.sessionId === scope.sessionId ? callbacks.current.liveDraftRef.current.value : (store.get(sessionDraftByIdAtom)[scope.sessionId] ?? ""));
	const current = () => scope.active && scopeRef.current === scope;
	const repaint = () => {
		if (current()) refresh((value) => value + 1);
	};
	const writeDraft = (value: string, caret?: number) => {
		const latest = callbacks.current;
		latest.setDraft(scope.sessionId, value);
		if (latest.liveDraftRef.current.sessionId !== scope.sessionId) return;
		latest.liveDraftRef.current = { sessionId: scope.sessionId, value };
		if (caret !== undefined) {
			latest.setCursor(caret);
			latest.caretRef.current = { pos: caret, forValue: value };
		}
	};
	const removeTokens = (removed: ComposerImageAttachment[]) => {
		const before = draft();
		const after = removeComposerImageTokens(before, removed);
		if (after === before) return;
		const latest = callbacks.current;
		const caret = latest.editorRef.current && latest.liveDraftRef.current.sessionId === scope.sessionId ? getComposerCaretOffset(latest.editorRef.current) : latest.cursor;
		writeDraft(after, removeComposerImageTokens(before.slice(0, caret), removed).length);
	};
	const allocate = (image: ImageContent): ComposerImageAttachment => {
		const numbers = store.get(sessionImageNumberByIdAtom);
		scope.nextNumber = Math.max(scope.nextNumber, numbers[scope.sessionId] ?? 0, ...images().map(composerImageNumber)) + 1;
		store.set(sessionImageNumberByIdAtom, { ...numbers, [scope.sessionId]: scope.nextNumber });
		return { ...image, composerReference: { id: crypto.randomUUID(), number: scope.nextNumber } };
	};
	const add = (image: ImageContent) => {
		if (!current()) return;
		store.set(setSessionAttachmentsAtom, { sessionId: scope.sessionId, value: (items) => [...items, allocate(image)] });
	};
	const queue = useComposerDropImages(options.sessionId, images, add, options.onError);

	useEffect(() => {
		if (!options.numbering && !options.references) return;
		if (images().every((image) => image.composerReference)) return;
		store.set(setSessionAttachmentsAtom, {
			sessionId: scope.sessionId,
			value: (items) => {
				scope.nextNumber = Math.max(scope.nextNumber, store.get(sessionImageNumberByIdAtom)[scope.sessionId] ?? 0, ...items.map((image: ComposerImageAttachment) => image.composerReference?.number ?? 0));
				return items.map((image: ComposerImageAttachment) => {
					if (image.composerReference) return image;
					return { ...image, composerReference: { id: crypto.randomUUID(), number: ++scope.nextNumber } };
				});
			},
		});
		store.set(sessionImageNumberByIdAtom, { ...store.get(sessionImageNumberByIdAtom), [scope.sessionId]: Math.max(scope.nextNumber, store.get(sessionImageNumberByIdAtom)[scope.sessionId] ?? 0) });
	}, [options.images, options.numbering, options.references, scope, store]);

	const cancel = () => {
		queue.cancel();
		scope.generation++;
		scope.replacements.clear();
		removeTokens([...scope.pending.values()]);
		scope.pending.clear();
		repaint();
	};
	useEffect(() => {
		scope.active = true;
		return () => {
			scope.active = false;
			removeTokens([...scope.pending.values()]);
			scope.pending.clear();
		};
	}, [scope]);

	const captureTarget = (cursor?: number): VoiceTranscriptionTarget => {
		const latest = callbacks.current;
		const offset = cursor ?? (latest.editorRef.current ? getComposerCaretOffset(latest.editorRef.current) : latest.cursor);
		return { sessionId: scope.sessionId, draft: draft(), from: offset, to: offset };
	};
	const enqueue = async (files: File[], insertionTarget = captureTarget()) => {
		if (!current() || !files.length) return;
		const accepted = files.map((file) => allocate({ type: "image", mimeType: file.type, data: "" }));
		for (const item of accepted) scope.pending.set(item.composerReference!.id, item);
		if (callbacks.current.references) {
			const before = draft();
			const latest = callbacks.current;
			const tokens = accepted.map(composerImageToken).join(" ");
			const result = resolveVoiceTranscriptionInsertion({ target: insertionTarget, currentSessionId: scope.sessionId, currentDraft: before, text: tokens });
			if (result.ok) writeDraft(result.value, result.caret);
			else latest.onError(new Error(attachmentCopy("referencePositionChanged")));
		}
		repaint();
		try {
			await queue.enqueue(files, {
				onImage: (image, _file, index) => {
					const reserved = accepted[index];
					if (!reserved || !current()) return;
					store.set(setSessionAttachmentsAtom, { sessionId: scope.sessionId, value: (items) => [...items, { ...image, composerReference: reserved.composerReference }] });
					scope.pending.delete(reserved.composerReference!.id);
					repaint();
				},
				onError: (error, _file, index) => {
					const failed = index === undefined ? accepted : [accepted[index]];
					removeTokens(failed);
					for (const item of failed) scope.pending.delete(item.composerReference!.id);
					repaint();
					if (current()) callbacks.current.onError(error);
				},
			});
		} finally {
			const unfinished = accepted.filter((item) => scope.pending.has(item.composerReference!.id));
			removeTokens(unfinished);
			for (const item of unfinished) scope.pending.delete(item.composerReference!.id);
			repaint();
		}
	};

	const replace = async (index: number) => {
		const target = images()[index];
		if (!target || !current()) return;
		const generation = scope.generation;
		const operation = Symbol();
		scope.replacements.add(operation);
		repaint();
		try {
			const paths = await desktopApi.dialog.pickFiles({ title: attachmentCopy("replaceImage") });
			const path = paths[0];
			if (!path || !current() || generation !== scope.generation) return;
			if (!isImageFilePath(path)) throw new Error(attachmentCopy("imageOnly"));
			const data = await desktopApi.files.readBase64(path, COMPOSER_IMAGE_MAX_BYTES);
			if (!current() || generation !== scope.generation || !images().includes(target)) return;
			if (!data) throw new Error(attachmentCopy("imageReadFailed"));
			const replacement = await processComposerImageFile(dataUrlToFile(data, imageMimeTypeFromPath(path), path.split(/[\\/]/).pop() ?? path));
			if (!current() || generation !== scope.generation || !images().includes(target)) return;
			if (images().reduce((sum, item) => sum + (item === target ? composerImageBytes(replacement) : composerImageBytes(item)), 0) > MAX_COMPOSER_DROP_IMAGE_BYTES) throw new ComposerDropImageBudgetError();
			store.set(setSessionAttachmentsAtom, { sessionId: scope.sessionId, value: (items) => items.map((item) => (item === target ? { ...replacement, composerReference: target.composerReference } : item)) });
		} catch (error) {
			if (current() && generation === scope.generation && images().includes(target)) callbacks.current.onError(error);
		} finally {
			scope.replacements.delete(operation);
			repaint();
		}
	};

	return {
		isCurrent: current,
		enqueue,
		captureTarget,
		cancel,
		hasPending: () => queue.hasPending() || scope.replacements.size > 0,
		pending: queue.pending || scope.replacements.size > 0,
		add,
		replace,
		remove: (index: number) => {
			const target = images()[index];
			if (!target) return;
			removeTokens([target]);
			store.set(setSessionAttachmentsAtom, { sessionId: scope.sessionId, value: (items) => items.filter((item) => item !== target) });
		},
		clear: () => {
			cancel();
			removeTokens(images());
			store.set(setSessionAttachmentsAtom, { sessionId: scope.sessionId, value: [] });
		},
		numbers: options.numbering || options.references ? options.images.map((image, index) => composerImageNumberLabel(composerImageNumber(image, index))) : undefined,
		validImageReferences: composerImageReferenceLabels([...options.images, ...scope.pending.values()]),
	};
}
