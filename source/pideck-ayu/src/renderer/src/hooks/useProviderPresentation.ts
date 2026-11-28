import { useEffect, useRef, useState } from "react";
import type { AppSettings } from "../../../shared/types";
import { desktopApi } from "../desktopApi";

type Presentation = Pick<AppSettings, "providerDisplayLabels" | "hiddenProviderLabels">;
let writeQueue: Promise<unknown> = Promise.resolve();

export function useProviderPresentation() {
	const [settings, setSettings] = useState<Presentation>({});
	const [pendingWrites, setPendingWrites] = useState(0);
	const [ready, setReady] = useState(false);
	const revision = useRef(0);
	const alive = useRef(true);
	useEffect(() => {
		alive.current = true;
		const before = revision.current;
		const off = desktopApi.settings.onApplyWindow((next) => {
			revision.current++;
			if (alive.current) {
				setSettings(next);
				setReady(true);
			}
		});
		void desktopApi.settings
			.get()
			.then((next) => {
				if (alive.current && revision.current === before) {
					setSettings(next);
					setReady(true);
				}
			})
			.catch(() => undefined);
		return () => {
			alive.current = false;
			off();
		};
	}, []);
	return {
		settings,
		ready,
		pending: pendingWrites > 0,
		update: async (patch: Partial<Presentation> | ((current: Presentation) => Partial<Presentation>)) => {
			setPendingWrites((count) => count + 1);
			const before = revision.current;
			// All headings share the same queue and re-read before updating a full preference array.
			const operation = writeQueue.then(async () => desktopApi.settings.update(typeof patch === "function" ? patch(await desktopApi.settings.get()) : patch));
			writeQueue = operation.catch(() => undefined);
			try {
				const next = await operation;
				if (alive.current && revision.current === before) {
					setSettings(next);
					setReady(true);
				}
			} finally {
				if (alive.current) setPendingWrites((count) => count - 1);
			}
		},
	};
}
