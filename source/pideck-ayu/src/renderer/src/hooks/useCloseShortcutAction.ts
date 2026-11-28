import { useEffect, useEffectEvent, type RefObject } from "react";
import { localCloseActions } from "../utils/closeShortcut";

export function useCloseShortcutAction(ref: RefObject<Element | null>, enabled: boolean, close: (id?: string) => void) {
	const closeItem = useEffectEvent(close);
	useEffect(() => {
		const owner = ref.current;
		if (!enabled || !owner) return;
		localCloseActions.set(owner, (id) => closeItem(id));
		return () => {
			localCloseActions.delete(owner);
		};
	}, [enabled, ref]);
}
