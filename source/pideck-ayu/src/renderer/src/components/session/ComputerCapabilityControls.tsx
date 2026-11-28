import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { Download, Loader2, Monitor, RefreshCw, ScanLine, Settings2, Square, Trash2 } from "lucide-react";
import { APP_SNAPSHOT_INSTALL_SOURCE, APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE, computerUseMcpConfig, resolveInstalledComputerCapabilities } from "../../../../shared/computerCapabilities";
import type { PiExtensionSummary } from "../../../../shared/types";
import { matchesExtensionPackage } from "../../../../shared/extensionPackageIdentity";
import { openSettingsAtom, settingsOpenAtom } from "../../atoms/app-ui-atoms";
import { computerPluginUpdateStatusAtom } from "../../atoms/computer-plugin-atoms";
import { extensionInventoryMutationCountAtom, extensionInventoryRevisionAtom } from "../../atoms/extension-inventory-atoms";
import { desktopApi } from "../../desktopApi";
import { computerCapabilityCopy } from "../../i18n/computerCapabilityCopy";
import { cn } from "../../lib/utils";
import { showNotice } from "../../utils/notice";
import { loadComputerCapabilityState } from "../../utils/loadComputerCapabilityState";
import { Button } from "../ui-shadcn/button";
import { Switch } from "../ui-shadcn/switch";
import { ComputerUseApprovalSetting } from "./ComputerUseApprovalSetting";

export type ComputerCapabilityControlsProps = {
	enabled: boolean;
	onChange: (enabled: boolean) => void;
	disabled?: boolean;
	busy?: boolean;
	projectId?: string;
	onRestart?: () => Promise<void>;
	onSnapshot?: (action: "capture" | "cancel") => void | Promise<void>;
	snapshotRunning?: boolean;
	snapshotCancelling?: boolean;
};

export function ComputerCapabilityControls(props: ComputerCapabilityControlsProps & { detail?: boolean }) {
	const words = computerCapabilityCopy();
	const store = useStore();
	const openSettings = useSetAtom(openSettingsAtom);
	const settingsOpen = useAtomValue(settingsOpenAtom);
	const backgroundUpdate = useAtomValue(computerPluginUpdateStatusAtom);
	const inventoryRevision = useAtomValue(extensionInventoryRevisionAtom);
	const refreshInventory = useSetAtom(extensionInventoryRevisionAtom);
	const manualChanges = useAtomValue(extensionInventoryMutationCountAtom);
	const setManualChanges = useSetAtom(extensionInventoryMutationCountAtom);
	// Read-only registry checks must not freeze all controls while the network is slow.
	const backgroundWorking = backgroundUpdate.phase === "updating" || manualChanges > 0;
	const [state, setState] = useState<ReturnType<typeof resolveInstalledComputerCapabilities> | null>(null);
	const [inventoryFailed, setInventoryFailed] = useState(false);
	const [mcpFailed, setMcpFailed] = useState(false);
	const [working, setWorking] = useState(false);
	const setPackageWorking = (busy: boolean) => {
		setWorking(busy);
		setManualChanges((count) => Math.max(0, count + (busy ? 1 : -1)));
	};
	const [autoUpdate, setAutoUpdate] = useState(false);
	const generation = useRef(0);
	const onChange = useRef(props.onChange);
	onChange.current = props.onChange;
	const refresh = useCallback(async () => {
		const request = ++generation.current;
		try {
			const [result, settings] = await Promise.all([loadComputerCapabilityState(desktopApi, props.projectId), props.detail ? desktopApi.settings.get().catch(() => null) : Promise.resolve(null)]);
			if (request !== generation.current) return;
			setState(result.state);
			setInventoryFailed(result.inventoryFailed);
			setMcpFailed(result.mcpFailed);
			if (settings) setAutoUpdate(settings.computerPluginAutoUpdate ?? true);
			if (result.state) onChange.current(result.state.computerEnabled);
		} catch {
			if (request === generation.current) {
				setInventoryFailed(true);
				setState(null);
			}
		}
	}, [props.projectId, props.detail]);
	useEffect(() => {
		// The detail view mounts while Settings is already open. Always load on
		// mount and on close so it can show installed state without a focus event.
		void refresh();
		const focus = () => {
			void refresh();
		};
		window.addEventListener("focus", focus);
		return () => {
			generation.current += 1;
			window.removeEventListener("focus", focus);
		};
	}, [refresh, settingsOpen, backgroundUpdate.revision, inventoryRevision]);
	const openStore = () => openSettings({ pane: "config", tab: "common", configSection: "extensions", backendPane: "pi" });
	const openMcp = () => openSettings({ pane: "config", tab: "common", configTab: "mcp", backendPane: "pi" });
	const canChange = () => {
		if (props.busy || props.disabled || working || store.get(extensionInventoryMutationCountAtom) > 0 || store.get(computerPluginUpdateStatusAtom).phase === "updating") {
			showNotice(words.busy, 4000);
			return false;
		}
		return true;
	};
	const toggleMcp = async () => {
		if (!canChange()) return;
		if (!state?.mcpInstalled) {
			openStore();
			return;
		}
		const enabled = !state.mcpEnabled;
		setPackageWorking(true);
		try {
			if (enabled) {
				const { extensions } = await desktopApi.extensions.list();
				for (const name of ["pi-mcp-adapter", "piagent-windows-computer-use-consent"]) {
					const extension = extensions.find((item) => matchesExtensionPackage(item, name));
					if (extension?.enabled === false) await desktopApi.extensions.toggle(extension.source, true, extension.scope);
				}
			}
			const config = await desktopApi.config.getMcp(props.projectId);
			const saved = await desktopApi.config.saveMcp(computerUseMcpConfig(config, enabled), config.writableRevision);
			if (!saved.valid) throw new Error(saved.error || words.invalidMcp);
			const effective = await desktopApi.config.getMcp(props.projectId);
			const effectiveServer = effective.servers.find((item) => item.name === "windows-computer-use");
			if (Boolean(effectiveServer && effectiveServer.definition.disabled !== true) !== enabled) throw new Error(words.override);
			if (props.onRestart) await props.onRestart();
			else showNotice(words.restart, 5000);
			props.onChange(enabled);
			await refresh();
		} catch (error) {
			showNotice(error instanceof Error ? error.message : String(error), 6000, "error");
		} finally {
			setPackageWorking(false);
		}
	};
	const setExtensionEnabled = async (packageName: string, enabled: boolean) => {
		if (!canChange()) return;
		setPackageWorking(true);
		try {
			const { extensions } = await desktopApi.extensions.list();
			const extension = extensions.find((item) => matchesExtensionPackage(item, packageName));
			if (!extension) {
				openStore();
				return;
			}
			await desktopApi.extensions.toggle(extension.source, enabled, extension.scope);
			if (props.onRestart) await props.onRestart();
			else showNotice(words.restart, 5000);
			refreshInventory((revision) => revision + 1);
			await refresh();
		} catch (error) {
			showNotice(String(error), 5000, "error");
		} finally {
			setPackageWorking(false);
		}
	};
	const toggleComputer = async () => {
		if (!canChange()) return;
		if (!state?.computerInstalled) {
			showNotice(words.install, 5000);
			openStore();
			return;
		}
		setPackageWorking(true);
		try {
			const { extensions } = await desktopApi.extensions.list();
			const plugin = extensions.find((item) => matchesExtensionPackage(item, COMMUNITY_COMPUTER_PACKAGE));
			const consent = extensions.find((item) => matchesExtensionPackage(item, "piagent-windows-computer-use-consent"));
			if (!plugin || !consent) throw new Error(words.install);
			const enabled = !state.communityEnabled;
			if (enabled && consent.enabled === false) await desktopApi.extensions.toggle(consent.source, true, consent.scope);
			await desktopApi.extensions.toggle(plugin.source, enabled, plugin.scope);
			if (props.onRestart) await props.onRestart();
			else showNotice(words.restart, 5000);
			refreshInventory((revision) => revision + 1);
			await refresh();
		} catch (error) {
			showNotice(String(error), 5000, "error");
		} finally {
			setPackageWorking(false);
		}
	};
	const managePlugin = async (action: "install" | "update" | "uninstall", source: string, scope?: PiExtensionSummary["scope"]) => {
		if (!canChange()) return;
		setPackageWorking(true);
		try {
			if (action === "install") await desktopApi.extensions.install(source);
			else if (action === "update") await desktopApi.extensions.updateOne(source);
			else await desktopApi.extensions.uninstall(source, scope);
			if (props.onRestart) await props.onRestart();
			else showNotice(words.restart, 5000);
			refreshInventory((revision) => revision + 1);
			await refresh();
		} catch (error) {
			showNotice(String(error), 6000, "error");
		} finally {
			setPackageWorking(false);
		}
	};
	const snapshot = async () => {
		if (props.snapshotRunning) {
			try {
				await props.onSnapshot?.("cancel");
			} catch (error) {
				showNotice(String(error), 6000, "error");
			}
			return;
		}
		if (!canChange()) return;
		if (!state?.snapshotInstalled) {
			openStore();
			return;
		}
		if (!state.snapshotEnabled) {
			if (!state.mcpEnabled) {
				showNotice(words.snapshotNeedsComputer, 5000);
				openMcp();
				return;
			}
			await setExtensionEnabled("piagent-app-snapshot", true);
			return;
		}
		try {
			await props.onSnapshot?.("capture");
		} catch (error) {
			showNotice(String(error), 5000, "error");
		}
	};
	const controls = (
		<div className="flex items-center gap-1">
			<Button
				variant="ghost"
				size="sm"
				className={cn("composer-bar-btn relative h-7 gap-1.5 rounded-md px-1.5 text-xs", state?.computerEnabled ? "text-foreground" : "text-muted-foreground")}
				aria-label={words.computer}
				aria-pressed={state?.computerEnabled ?? false}
				disabled={working || backgroundWorking || Boolean(props.busy)}
				title={!state ? words.checking : !state.computerInstalled ? words.install : state.computerEnabled ? words.disable : words.enable}
				onClick={() => void toggleComputer()}
			>
				{working ? <Loader2 size={15} className="animate-pideck-spin" /> : <Monitor size={15} />}
				{props.detail ? <span>{words.computer}</span> : null}
				{state?.computerEnabled && <span className={props.detail ? "size-1.5 rounded-full bg-emerald-500" : "absolute top-0.5 right-0.5 size-1.5 rounded-full bg-emerald-500"} aria-hidden="true" />}
			</Button>
			{!props.detail || props.onSnapshot ? (
				<Button
					variant="ghost"
					size="sm"
					className={cn("composer-bar-btn h-7 gap-1.5 rounded-md px-1.5 text-xs", state?.snapshotEnabled ? "text-foreground" : "text-muted-foreground")}
					aria-label={props.snapshotRunning ? words.cancelSnapshot : words.snapshot}
					disabled={props.snapshotCancelling || working || backgroundWorking || (!props.snapshotRunning && props.busy) || (!props.onSnapshot && state?.snapshotEnabled)}
					title={!state?.snapshotInstalled ? words.install : !state.snapshotEnabled ? words.enableSnapshot : words.snapshotHint}
					onClick={() => void snapshot()}
				>
					{props.snapshotCancelling ? <Loader2 size={15} className="animate-pideck-spin" /> : props.snapshotRunning ? <Square size={15} /> : <ScanLine size={15} />}
					{props.detail ? <span>{props.snapshotCancelling ? words.cancellingSnapshot : props.snapshotRunning ? words.cancelSnapshot : words.snapshot}</span> : null}
				</Button>
			) : null}
		</div>
	);
	if (!props.detail) return controls;
	return (
		<section className="space-y-4">
			<h3 className="text-lg font-semibold">
				{words.computer} / {words.snapshot}
			</h3>
			<p className="text-sm text-muted-foreground">{words.description}</p>
			<ComputerUseApprovalSetting />
			{(inventoryFailed || mcpFailed) && (
				<div className="flex items-center justify-between gap-3 rounded-lg border border-border-subtle p-3 text-sm" role="status">
					<span>{inventoryFailed ? words.inventoryFailed : words.mcpFailed}</span>
					<Button variant="outline" size="sm" onClick={() => void refresh()}>
						{words.retry}
					</Button>
				</div>
			)}
			{controls}
			<div className="rounded-xl border border-border-subtle p-4 text-sm">
				<StatusRow label="Windows-MCP" installed={state?.mcpKnown ? state.mcpInstalled : undefined} enabled={Boolean(state?.mcpEnabled)} words={words} checkingFailed={inventoryFailed || mcpFailed} disabled={working || backgroundWorking || props.busy} onToggle={() => void toggleMcp()} onInstall={openMcp} />
				<StatusRow
					label="Pi Snapshot"
					installed={state?.snapshotInstalled}
					enabled={Boolean(state?.snapshotEnabled)}
					toggleEnabled={Boolean(state?.snapshotExtensionEnabled)}
					needsSetup={Boolean(state?.snapshotInstalled && state.snapshotExtensionEnabled && !state.snapshotEnabled)}
					checkingFailed={inventoryFailed}
					words={words}
					extension={state?.snapshotExtension}
					disabled={working || backgroundWorking || props.busy}
					onToggle={(enabled) => void setExtensionEnabled(APP_SNAPSHOT_PACKAGE, enabled)}
					onInstall={() => void managePlugin("install", APP_SNAPSHOT_INSTALL_SOURCE)}
					onUpdate={() => void managePlugin("update", state!.snapshotSource!)}
					onUninstall={() => void managePlugin("uninstall", state!.snapshotSource!, state?.snapshotExtension?.scope)}
				/>
				<StatusRow
					label={words.computerPlugin}
					installed={state?.communityInstalled}
					enabled={Boolean(state?.computerEnabled)}
					toggleEnabled={Boolean(state?.communityEnabled)}
					needsSetup={Boolean(state?.communityInstalled && state.communityEnabled && !state.computerEnabled)}
					checkingFailed={inventoryFailed}
					words={words}
					extension={state?.communityExtension}
					disabled={working || backgroundWorking || props.busy}
					onToggle={() => void toggleComputer()}
					onInstall={() => void managePlugin("install", `npm:${COMMUNITY_COMPUTER_PACKAGE}`)}
					onUpdate={() => void managePlugin("update", state!.communityExtension!.source)}
					onUninstall={() => void managePlugin("uninstall", state!.communityExtension!.source, state?.communityExtension?.scope)}
				/>
			</div>
			<p className="text-xs text-muted-foreground">{words.snapshotRelease}</p>
			{state?.snapshotInstalled && state.snapshotExtensionEnabled && !state.snapshotEnabled && <p className="text-xs text-muted-foreground">{words.snapshotNeedsComputer}</p>}
			{state?.communityInstalled && state.communityEnabled && !state.computerEnabled && <p className="text-xs text-muted-foreground">{words.computerNeedsConsent}</p>}
			<label className="flex items-center justify-between gap-3 text-sm">
				<span>{words.autoUpdate}</span>
				<Switch
					checked={autoUpdate}
					disabled={working}
					aria-label={words.autoUpdate}
					onCheckedChange={async (enabled) => {
						try {
							await desktopApi.settings.update({ computerPluginAutoUpdate: enabled });
							setAutoUpdate(enabled);
						} catch (error) {
							showNotice(String(error), 5000, "error");
						}
					}}
				/>
			</label>
			<p className="text-xs text-muted-foreground">{words.autoUpdateHint}</p>
			{backgroundUpdate.error && (
				<p className="text-xs text-muted-foreground" role="status">
					{words.autoUpdateFailed}: {backgroundUpdate.error}
				</p>
			)}
			<div className="flex flex-wrap gap-2">
				<Button variant="outline" size="sm" onClick={openStore}>
					{words.update}
				</Button>
				<Button variant="outline" size="sm" onClick={openMcp}>
					<Settings2 size={14} />
					MCP
				</Button>
				<Button
					variant="outline"
					size="sm"
					disabled={working || backgroundWorking || props.busy}
					onClick={async () => {
						if (!state?.snapshotInstalled) await managePlugin("install", APP_SNAPSHOT_INSTALL_SOURCE);
						if (!state?.communityInstalled) await managePlugin("install", `npm:${COMMUNITY_COMPUTER_PACKAGE}`);
					}}
				>
					{words.restoreDefaults}
				</Button>
			</div>
		</section>
	);
}

function StatusRow(props: {
	label: string;
	installed?: boolean;
	enabled: boolean;
	toggleEnabled?: boolean;
	needsSetup?: boolean;
	checkingFailed?: boolean;
	words: ReturnType<typeof computerCapabilityCopy>;
	extension?: PiExtensionSummary;
	disabled?: boolean;
	onToggle?: (enabled: boolean) => void;
	onInstall?: () => void;
	onUpdate?: () => void;
	onUninstall?: () => void;
}) {
	return (
		<div className="flex items-center justify-between gap-3 py-2">
			<span className={cn(!props.installed && "text-muted-foreground")}>
				{props.label}
				{props.extension?.currentVersion && <span className="ml-2 text-xs text-muted-foreground">{props.extension.currentVersion}</span>}
			</span>
			<span className={cn("flex items-center gap-2 text-xs", props.enabled ? "text-emerald-600" : "text-muted-foreground")}>
				<span className={cn("size-1.5 rounded-full", props.enabled ? "bg-emerald-500" : "bg-muted-foreground/40")} />
				{props.installed === undefined
					? props.checkingFailed
						? props.words.checkFailed
						: props.words.checking
					: !props.installed
						? props.words.missing
						: props.extension?.loadError
							? props.extension.loadError === "helper-missing"
								? props.words.helperMissing
								: props.words.filesMissing
							: props.needsSetup
								? props.words.needsSetup
								: props.enabled
									? props.words.enabled
									: props.words.off}
				{props.installed && props.onToggle && <Switch checked={props.toggleEnabled ?? props.enabled} onCheckedChange={props.onToggle} disabled={props.disabled} aria-label={props.label} />}
				{(props.installed === false || props.extension?.loadError) && props.onInstall && (
					<Button variant="ghost" size="icon-sm" aria-label={`${props.words.installPlugin}: ${props.label}`} title={props.words.installPlugin} disabled={props.disabled} onClick={props.onInstall}>
						<Download size={14} />
					</Button>
				)}
				{props.installed && props.onUpdate && (
					<Button variant="ghost" size="icon-sm" aria-label={`${props.words.updatePlugin}: ${props.label}`} title={props.words.updatePlugin} disabled={props.disabled} onClick={props.onUpdate}>
						<RefreshCw size={14} />
					</Button>
				)}
				{props.installed && props.onUninstall && (
					<Button variant="ghost" size="icon-sm" aria-label={`${props.words.uninstallPlugin}: ${props.label}`} title={props.words.uninstallPlugin} disabled={props.disabled} onClick={props.onUninstall}>
						<Trash2 size={14} />
					</Button>
				)}
			</span>
		</div>
	);
}

export function ComputerCapabilitySettings(props: ComputerCapabilityControlsProps) {
	return <ComputerCapabilityControls {...props} detail />;
}
