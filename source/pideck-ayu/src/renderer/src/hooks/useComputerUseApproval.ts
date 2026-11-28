import { useCallback, useEffect, useRef, useState } from "react";
import { desktopApi } from "../desktopApi";
import { SECURITY_CONFIG_CHANGED_EVENT } from "../utils/securityConfigEvents";

/** Save the computer consent opt-in independently of plugin enablement and settings drafts. */
export function useComputerUseApproval() {
	const [checked, setChecked] = useState(false);
	const [ready, setReady] = useState(false);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState<"load" | "save" | null>(null);
	const mounted = useRef(false);
	const generation = useRef(0);
	const readyRef = useRef(false);
	const savingRef = useRef(false);
	const refresh = useCallback(async () => {
		if (savingRef.current) return;
		const request = ++generation.current;
		try {
			const config = await desktopApi.security.getConfig();
			if (!mounted.current || request !== generation.current) return;
			setChecked(config.computerUseAutoApprove === true);
			readyRef.current = true;
			setReady(true);
			setError(null);
		} catch {
			if (!mounted.current || request !== generation.current) return;
			readyRef.current = false;
			setReady(false);
			setError("load");
		}
	}, []);
	useEffect(() => {
		mounted.current = true;
		void refresh();
		const onFocus = () => void refresh();
		window.addEventListener("focus", onFocus);
		return () => {
			mounted.current = false;
			generation.current += 1;
			window.removeEventListener("focus", onFocus);
		};
	}, [refresh]);
	const setEnabled = useCallback(async (enabled: boolean) => {
		if (!mounted.current || !readyRef.current || savingRef.current) return;
		savingRef.current = true;
		generation.current += 1;
		setSaving(true);
		setError(null);
		try {
			// Only this field belongs to this editor. Never send stale levels or session overrides.
			const result = await desktopApi.security.updateConfig({ computerUseAutoApprove: enabled });
			if (result.ok) window.dispatchEvent(new Event(SECURITY_CONFIG_CHANGED_EVENT));
			if (!mounted.current) return;
			if (!result.ok) {
				setError("save");
				return;
			}
			setChecked(result.config.computerUseAutoApprove === true);
		} catch {
			if (mounted.current) setError("save");
		} finally {
			savingRef.current = false;
			if (mounted.current) setSaving(false);
		}
	}, []);
	return { checked, ready, saving, error, refresh, setEnabled };
}
