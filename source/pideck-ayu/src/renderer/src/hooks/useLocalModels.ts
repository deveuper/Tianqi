import { useCallback, useEffect, useRef, useState } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import type { LocalBatImport, LocalModelProfile, LocalModelsState, LocalRuntimeCapabilities, LocalRuntimeInspection, LocalRuntimeInstallation, LocalRuntimeRelease, LocalRuntimeStatus } from "../../../shared/types/localModels";
import { desktopApi } from "../desktopApi";
import { t } from "../i18n";
import {
	localModelsBatImportAtom,
	localModelsCapabilitiesAtom,
	localModelsErrorAtom,
	localModelsInstallationsAtom,
	localModelsInspectionsAtom,
	localModelsLoadingAtom,
	localModelsNoticeAtom,
	localModelsOperationAtom,
	localModelsReleasesAtom,
	localModelsStateAtom,
	type LocalModelsOperation,
} from "../atoms/local-models-atoms";

type ActionResult<T> = { ok: true; value: T } | { ok: false };

export type LocalModelsController = {
	state: LocalModelsState | null;
	loading: boolean;
	error: string | null;
	refreshError: string | null;
	notice: string | null;
	operation: LocalModelsOperation | null;
	installations: LocalRuntimeInstallation[];
	capabilities: Record<string, LocalRuntimeCapabilities>;
	inspections: Record<string, LocalRuntimeInspection>;
	batImport: LocalBatImport | null;
	releases: LocalRuntimeRelease[];
	refresh: () => Promise<LocalModelsState | null>;
	setEnabled: (enabled: boolean) => Promise<ActionResult<LocalModelsState>>;
	discover: (manualPath?: string) => Promise<ActionResult<LocalRuntimeInstallation[]>>;
	pickFile: (kind: "executable" | "model" | "mmproj" | "bat") => Promise<string | null>;
	probe: (profile: LocalModelProfile) => Promise<ActionResult<LocalRuntimeCapabilities>>;
	inspect: (profileId: string) => Promise<ActionResult<LocalRuntimeInspection>>;
	start: (profileId: string) => Promise<ActionResult<LocalRuntimeStatus>>;
	stop: (profileId: string) => Promise<ActionResult<LocalRuntimeStatus>>;
	saveProfile: (profile: LocalModelProfile) => Promise<ActionResult<LocalModelsState>>;
	removeProfile: (profileId: string) => Promise<ActionResult<LocalModelsState>>;
	modelAction: (profileId: string, modelId: string, action: "load" | "unload") => Promise<ActionResult<LocalRuntimeInspection>>;
	readBat: (path: string) => Promise<ActionResult<LocalBatImport>>;
	clearBatImport: () => void;
	loadReleases: () => Promise<ActionResult<LocalRuntimeRelease[]>>;
	installRuntime: (tag: string, assetName: string) => Promise<ActionResult<LocalModelsState>>;
	rollbackRuntime: () => Promise<ActionResult<LocalModelsState>>;
	cancel: () => Promise<void>;
	setNotice: (message: string | null) => void;
};

/** Loads local-runtime state for the settings surface and keeps its service status fresh while enabled. */
export function useLocalModels(): LocalModelsController {
	const [state, setState] = useAtom(localModelsStateAtom);
	const [loading, setLoading] = useAtom(localModelsLoadingAtom);
	const [error, setError] = useAtom(localModelsErrorAtom);
	const [refreshError, setRefreshError] = useState<string | null>(null);
	const [notice, setNotice] = useAtom(localModelsNoticeAtom);
	const [operation, setOperation] = useAtom(localModelsOperationAtom);
	const [installations, setInstallations] = useAtom(localModelsInstallationsAtom);
	const [capabilities, setCapabilities] = useAtom(localModelsCapabilitiesAtom);
	const [inspections, setInspections] = useAtom(localModelsInspectionsAtom);
	const [batImport, setBatImport] = useAtom(localModelsBatImportAtom);
	const [releases, setReleases] = useAtom(localModelsReleasesAtom);
	const requestId = useRef(0);
	const operationBusy = useRef(false);

	const refresh = useCallback(async (silent = false) => {
		const currentRequest = ++requestId.current;
		if (!silent) setLoading(true);
		try {
			const next = await desktopApi.localModels.getState();
			if (currentRequest === requestId.current) {
				setState(next);
				setRefreshError(null);
			}
			return next;
		} catch (cause) {
			if (currentRequest === requestId.current) setRefreshError(cause instanceof Error ? cause.message : String(cause));
			return null;
		} finally {
			if (currentRequest === requestId.current && !silent) setLoading(false);
		}
	}, [setLoading, setState]);

	const execute = useCallback(async <T,>(label: string, action: () => Promise<T>, cancelId?: string): Promise<ActionResult<T>> => {
		if (operationBusy.current) return { ok: false };
		operationBusy.current = true;
		setOperation({ label, cancelId });
		setError(null);
		setNotice(null);
		try {
			const value = await action();
			await refresh();
			return { ok: true, value };
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			return { ok: false };
		} finally {
			operationBusy.current = false;
			setOperation(null);
		}
	}, [refresh, setError, setNotice, setOperation]);

	useEffect(() => {
		void refresh();
	}, [refresh]);

	useEffect(() => {
		if (!state?.config.enabled) return;
		const timer = window.setInterval(() => void refresh(true), 3000);
		return () => window.clearInterval(timer);
	}, [refresh, state?.config.enabled]);

	const setEnabled = useCallback((enabled: boolean) => execute(t("localModels.toggleBusy"), () => desktopApi.localModels.setEnabled(enabled)), [execute]);
	const discover = useCallback(async (manualPath?: string) => {
		const result = await execute(t("localModels.discoverBusy"), () => desktopApi.localModels.discover(manualPath));
		if (result.ok) setInstallations(result.value);
		return result;
	}, [execute, setInstallations]);
	const pickFile = useCallback(async (kind: "executable" | "model" | "mmproj" | "bat") => {
		setError(null);
		try {
			const path = await desktopApi.localModels.chooseFile(kind);
			setNotice(path ? null : t("localModels.cancelled"));
			return path;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
			return null;
		}
	}, [setError, setNotice]);
	const probe = useCallback(async (profile: LocalModelProfile) => {
		const result = await execute(t("localModels.probeBusy"), () => desktopApi.localModels.probe(profile.executablePath ?? "", profile.id), profile.id);
		if (result.ok) setCapabilities((current) => ({ ...current, [profile.id]: result.value }));
		return result;
	}, [execute, setCapabilities]);
	const inspect = useCallback(async (profileId: string) => {
		const result = await execute(t("localModels.inspectBusy"), () => desktopApi.localModels.inspect(profileId), profileId);
		if (result.ok) setInspections((current) => ({ ...current, [profileId]: result.value }));
		return result;
	}, [execute, setInspections]);
	const start = useCallback((profileId: string) => execute(t("localModels.startBusy"), () => desktopApi.localModels.start(profileId), profileId), [execute]);
	const stop = useCallback((profileId: string) => execute(t("localModels.stopBusy"), () => desktopApi.localModels.stop(profileId)), [execute]);
	const saveProfile = useCallback((profile: LocalModelProfile) => execute(t("localModels.saveBusy"), () => desktopApi.localModels.saveProfile(profile)), [execute]);
	const removeProfile = useCallback((profileId: string) => execute(t("localModels.removeBusy"), () => desktopApi.localModels.removeProfile(profileId)), [execute]);
	const modelAction = useCallback(async (profileId: string, modelId: string, action: "load" | "unload") => {
		const result = await execute(action === "load" ? t("localModels.loadBusy") : t("localModels.unloadBusy"), () => desktopApi.localModels.modelAction(profileId, modelId, action), profileId);
		if (result.ok) setInspections((current) => ({ ...current, [profileId]: result.value }));
		return result;
	}, [execute, setInspections]);
	const readBat = useCallback(async (path: string) => {
		const result = await execute(t("localModels.readBatBusy"), () => desktopApi.localModels.readBat(path));
		if (result.ok) setBatImport(result.value);
		return result;
	}, [execute, setBatImport]);
	const clearBatImport = useCallback(() => setBatImport(null), [setBatImport]);
	const loadReleases = useCallback(async () => {
		const result = await execute(t("localModels.releasesBusy"), () => desktopApi.localModels.getReleases(), "releases");
		if (result.ok) setReleases(result.value);
		return result;
	}, [execute, setReleases]);
	const installRuntime = useCallback((tag: string, assetName: string) => execute(t("localModels.installBusy"), () => desktopApi.localModels.installRuntime(tag, assetName), "install"), [execute]);
	const rollbackRuntime = useCallback(() => execute(t("localModels.rollbackBusy"), () => desktopApi.localModels.rollbackRuntime()), [execute]);
	const cancel = useCallback(async () => {
		if (!operation?.cancelId) return;
		try {
			await desktopApi.localModels.cancel(operation.cancelId);
			setNotice(t("localModels.cancelRequested"));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		}
	}, [operation, setError, setNotice]);

	return { state, loading, error, refreshError, notice, operation, installations, capabilities, inspections, batImport, releases, refresh, setEnabled, discover, pickFile, probe, inspect, start, stop, saveProfile, removeProfile, modelAction, readBat, clearBatImport, loadReleases, installRuntime, rollbackRuntime, cancel, setNotice };
}

export type { ActionResult as LocalModelsActionResult };
