import { useEffect, useRef, useState } from "react";
import { normalizeSidebarProjectAppearance, type SidebarProjectAppearance } from "../../../shared/sidebarProjectAppearance";
import { desktopApi } from "../desktopApi";
import { showNotice } from "../utils/notice";

export function useSidebarProjectAppearance() {
	const [appearance, setAppearance] = useState<Record<string, SidebarProjectAppearance>>({});
	const [ready, setReady] = useState(false);
	const [saving, setSaving] = useState(false);
	const busy = useRef(false);
	useEffect(() => {
		let disposed = false;
		const refresh = () => void desktopApi.settings
			.get()
			.then((settings) => {
				if (disposed) return;
				setAppearance(normalizeSidebarProjectAppearance(settings.sidebarProjectAppearance));
				setReady(true);
			})
			.catch((error) => showNotice(String(error)));
		refresh();
		const unsubscribe = desktopApi.projects.onChanged(refresh);
		return () => {
			disposed = true;
			unsubscribe();
		};
	}, []);
	const save = async (id: string, choice?: SidebarProjectAppearance): Promise<boolean> => {
		if (!ready || busy.current) return false;
		busy.current = true;
		setSaving(true);
		try {
			// Read latest settings before changing one project so other windows' choices survive.
			const latest = normalizeSidebarProjectAppearance((await desktopApi.settings.get()).sidebarProjectAppearance);
			if (choice) latest[id] = choice;
			else delete latest[id];
			const updated = await desktopApi.settings.update({ sidebarProjectAppearance: latest });
			setAppearance(normalizeSidebarProjectAppearance(updated.sidebarProjectAppearance));
			return true;
		} catch (error) {
			showNotice(String(error));
			return false;
		} finally {
			busy.current = false;
			setSaving(false);
		}
	};
	return { appearance, ready, saving, save };
}
