import { useEffect, useRef, useState } from "react";
import type { ImageContent } from "../../../shared/types";
import { createComposerDropImageQueue, type ComposerDropImageQueue } from "../utils/composerDrop";
import { processComposerImageFile } from "../utils/composerImages";

/** A delayed image decode belongs only to the composer session that accepted the drop. */
export function useComposerDropImages(sessionId: string, getImages: () => readonly ImageContent[], onImage: (image: ImageContent) => void, onError: (error: unknown) => void) {
	const callbacks = useRef({ getImages, onImage, onError });
	const [, refreshPending] = useState(0);
	callbacks.current = { getImages, onImage, onError };
	const scopeRef = useRef<{ sessionId: string; active: boolean; enqueue?: ComposerDropImageQueue }>({ sessionId, active: true });
	if (scopeRef.current.sessionId !== sessionId) scopeRef.current = { sessionId, active: true };
	const scope = scopeRef.current;
	if (!scope.enqueue) {
		scope.enqueue = createComposerDropImageQueue({
			processImage: processComposerImageFile,
			isCurrent: () => scope.active && scopeRef.current === scope,
			getImages: () => callbacks.current.getImages(),
			onImage: (image) => callbacks.current.onImage(image),
			onError: (error) => callbacks.current.onError(error),
			onPendingChange: () => {
				if (scope.active && scopeRef.current === scope) refreshPending((value) => value + 1);
			},
		});
	}
	useEffect(() => {
		scope.active = true;
		return () => {
			scope.active = false;
			scope.enqueue?.invalidate();
		};
	}, [scope]);
	return { enqueue: scope.enqueue, hasPending: scope.enqueue.hasPending, pending: scope.enqueue.hasPending(), cancel: scope.enqueue.invalidate };
}
