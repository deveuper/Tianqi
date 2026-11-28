import { useEffect, useRef, useState } from "react";

type NavigationActions = {
	navigate: () => void;
	save: () => Promise<boolean>;
	discard: () => void | Promise<void>;
	cancel?: () => void;
};

/** Navigation waits for an explicit save/discard choice; failed saves retain both draft and destination. */
export function useUnsavedNavigation() {
	const pending = useRef<NavigationActions | null>(null);
	const busy = useRef(false);
	const [open, setOpen] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => () => {
		const actions = pending.current;
		pending.current = null;
		actions?.cancel?.();
	}, []);
	const cancel = () => {
		if (busy.current) return;
		const actions = pending.current;
		pending.current = null;
		actions?.cancel?.();
		setOpen(false);
		setError(null);
	};
	const request = (dirty: boolean, actions: NavigationActions) => {
		if (busy.current) { actions.cancel?.(); return; }
		if (!dirty && !pending.current) return actions.navigate();
		// Rapid clicks before the dialog paints retain the latest requested destination.
		const previous = pending.current;
		pending.current = actions;
		if (previous !== actions) previous?.cancel?.();
		setError(null);
		setOpen(true);
	};
	const resolve = async (save: boolean) => {
		const actions = pending.current;
		if (!actions || busy.current) return;
		busy.current = true;
		setSaving(true);
		setError(null);
		try {
			if (save) {
				if (!(await actions.save())) {
					setError("");
					return;
				}
			} else await actions.discard();
			if (pending.current !== actions) return;
			pending.current = null;
			setOpen(false);
			actions.navigate();
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : String(failure));
		} finally {
			busy.current = false;
			setSaving(false);
		}
	};
	return { open, saving, error, request, cancel, save: () => resolve(true), discard: () => resolve(false) };
}
