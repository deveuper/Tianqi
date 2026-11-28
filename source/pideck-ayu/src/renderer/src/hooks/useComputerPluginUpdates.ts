import { useEffect, useRef, useState } from "react";
import { useAtomValue, useStore } from "jotai";
import type { PiDesktopApi } from "../../../preload";
import { APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE } from "../../../shared/computerCapabilities";
import { matchesExtensionPackage } from "../../../shared/extensionPackageIdentity";
import { computerPluginUpdateStatusAtom, workingAgentsAtom } from "../atoms/computer-plugin-atoms";
import { extensionInventoryMutationCountAtom } from "../atoms/extension-inventory-atoms";

export const COMPUTER_PLUGIN_UPDATE_INTERVAL_MS = 2 * 60 * 60 * 1000;
const packages = [APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE];

/** One App-level lifecycle: updates installed plugins when idle, never installs or restarts. */
export function useComputerPluginUpdates(options: { api: PiDesktopApi; ready: boolean; enabled: boolean }): void {
	const { api, ready, enabled } = options;
	const store = useStore();
	const busy = useAtomValue(workingAgentsAtom);
	const manualChanges = useAtomValue(extensionInventoryMutationCountAtom);
	const [running, setRunning] = useState(false);
	const inFlight = useRef(false);
	const nextCheckAt = useRef(0);
	const liveOptions = useRef(options);
	liveOptions.current = options;
	const mounted = useRef(true);
	useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

	useEffect(() => {
		if (!enabled) nextCheckAt.current = 0;
		if (!ready || !enabled || busy || manualChanges > 0 || running) return;
		const canRun = () => mounted.current && liveOptions.current.ready && liveOptions.current.enabled && !store.get(workingAgentsAtom) && store.get(extensionInventoryMutationCountAtom) === 0;
		const timer = setTimeout(() => {
			if (inFlight.current || !canRun()) return;
			inFlight.current = true;
			setRunning(true);
			void (async () => {
				let finished = false;
				let error: string | undefined;
				try {
					const settings = await api.settings.get();
					if (!canRun()) return;
					if (settings.computerPluginAutoUpdate === false) { finished = true; return; }
					const { extensions: installed } = await api.extensions.list(false);
					if (!canRun()) return;
					const eligible = packages.filter((name) => !(settings.removedComputerPlugins ?? []).includes(name) && installed.some((extension) => matchesExtensionPackage(extension, name)));
					if (!eligible.length) { finished = true; return; }
					store.set(computerPluginUpdateStatusAtom, (previous) => ({ ...previous, phase: "checking", error: undefined }));
					const { extensions } = await api.extensions.list(true);
					for (const name of eligible) {
						if (!canRun()) return;
						const extension = extensions.find((item) => matchesExtensionPackage(item, name));
						if (extension?.updateError) error = extension.updateError;
						if (!extension?.hasUpdate) continue;
						// A removal or switch change during the registry request must take effect now.
						const currentSettings = await api.settings.get();
						if (!canRun()) return;
						if (currentSettings.computerPluginAutoUpdate === false) { finished = true; return; }
						if ((currentSettings.removedComputerPlugins ?? []).includes(name)) continue;
						const { extensions: current } = await api.extensions.list(false);
						const stillInstalled = current.find((item) => matchesExtensionPackage(item, name));
						if (!canRun()) return;
						if (!stillInstalled) continue;
						store.set(computerPluginUpdateStatusAtom, (previous) => ({ ...previous, phase: "updating" }));
						await api.extensions.updateOne(stillInstalled.source);
					}
					finished = true;
				} catch (cause) {
					error = cause instanceof Error ? cause.message : String(cause);
					finished = true;
				} finally {
					// Interrupted checks resume as soon as the tasks finish; failures wait for the next interval.
					if (finished) nextCheckAt.current = Date.now() + COMPUTER_PLUGIN_UPDATE_INTERVAL_MS;
					store.set(computerPluginUpdateStatusAtom, (previous) => ({ phase: "idle", revision: previous.revision + 1, error }));
					inFlight.current = false;
					if (mounted.current) setRunning(false);
				}
			})();
		}, Math.max(0, nextCheckAt.current - Date.now()));
		return () => clearTimeout(timer);
	}, [api, ready, enabled, busy, manualChanges, running, store]);
}
