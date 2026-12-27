import type { AppInfo, AppSettings, PiCliUpdateResult, PiInstallStatus, PiUpdateCheckResult } from "../../../../../shared/types";
import { useAtomValue } from "jotai";
import { useState } from "react";
import { desktopApi } from "../../../desktopApi";
import { updateStatusAtom } from "../../../atoms/update-atoms";
import { t } from "../../../i18n";
import { Button } from "../../ui-shadcn/button";
import { SettingsSection } from "./SettingsStorageTab";
import { piEnvironmentLabel } from "./piEnvironmentLabel";
import { AppUpdateCard } from "./AppUpdateCard";
import { SettingSwitchRow } from "./SettingRows";
import { UpdateSourceSetting } from "./UpdateSourceSetting";
import { ResourceUpdatesPanel } from "./ResourceUpdatesPanel";

type UpdatesTabProps = {
	draft: AppSettings;
	updateDraft: (patch: Partial<AppSettings>) => void;
	appInfo: AppInfo;
	piStatus: PiInstallStatus | null;
	piChecking: boolean;
	onCheckPi: () => Promise<void> | void;
	onEnsureWslSettingsSaved: () => Promise<boolean>;
	onRegistryChange: (registry: NonNullable<AppSettings["pluginRegistry"]>) => Promise<boolean>;
	piUpdateChecking: boolean;
	onCheckPiUpdate: () => void;
	piUpdating: boolean;
	onUpdatePi: () => void;
	piUpdateCheck: PiUpdateCheckResult | null;
	piUpdateResult: PiCliUpdateResult | null;
	piUpdateProgress?: import("../../../../../shared/types").PiUpdateProgress | null;
	piUpdateLog?: string[];
	updateChecking: boolean;
	onCheckUpdate: () => void;
	onDownloadUpdate: () => void;
	onInstallUpdate: () => void;
};

export function UpdatesTab(props: UpdatesTabProps) {
	const [releaseError, setReleaseError] = useState<"local" | "remote" | null>(null);
	const [probe, setProbe] = useState<"pending" | { error: string } | null>(null);
	const probeError = probe !== "pending" ? probe?.error : undefined;
	// App 的初始占位值尚未确认发行版，不能启动非受管检查并缓存可更新的上游资源。
	const waitingForEdition = props.appInfo.version === "-";
	const updateStatus = useAtomValue(updateStatusAtom);
	const piUpdateStatus = props.piUpdateCheck ?? updateStatus?.piCli ?? null;
	const piUpdateNotice = piUpdateStatus?.hasUpdate && piUpdateStatus.latestVersion ? piUpdateStatus : null;
	const phase = props.piUpdateProgress?.phase;
	const updating = phase ? phase !== "done" && phase !== "error" : props.piUpdating;
	const progressPhase = phase === "done" || phase === "error" ? "checking" : (phase ?? "checking");
	const busy = updating || props.piUpdating || props.piUpdateChecking || props.piChecking || probe === "pending";

	async function handleCheckEnvironment() {
		if (busy) return;
		setProbe("pending");
		try {
			if (!(await props.onEnsureWslSettingsSaved())) {
				setProbe({ error: t("config.saveFailed") });
				return;
			}
			await props.onCheckPi();
			setProbe(null);
		} catch (error) {
			setProbe({ error: t("settings.detectFailed", { error: error instanceof Error ? error.message : String(error) }) });
		}
	}

	return (
		<div className="flex flex-col gap-4">
			<SettingsSection title={t("settings.piUpdateSection")} description={t("settings.piUpdateSectionDesc")}>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<div className="setting-pi-status-text">
						<strong>Pi Agent</strong>
						<span aria-live="polite">{piEnvironmentLabel(props)}</span>
						{props.piStatus && !props.piStatus.installed && props.piStatus.error && <span className="setting-status error break-all">{props.piStatus.error}</span>}
					</div>
					<div className="flex flex-wrap gap-2">
						<Button variant="secondary" onClick={handleCheckEnvironment} disabled={busy}>
							{props.piChecking || probe === "pending" ? t("settings.detecting") : t("settings.detectEnvironment")}
						</Button>
						<Button variant="secondary" onClick={props.onCheckPiUpdate} loading={props.piUpdateChecking} disabled={busy}>
							{t("settings.checkPiUpdate")}
						</Button>
						<Button variant="default" onClick={props.onUpdatePi} loading={updating || props.piUpdating} disabled={busy || !props.piStatus?.installed || !piUpdateStatus?.hasUpdate}>
							{t("settings.updatePi")}
						</Button>
					</div>
				</div>
				{probeError && (
					<p role="alert" className="mt-3 break-all text-caption text-destructive">
						{probeError}
					</p>
				)}
				{updating && (
					<div className="mt-3 rounded-md border border-border px-3 py-2" aria-live="polite" data-testid="pi-core-update-progress">
						<p className="text-caption text-text-primary">{t(`settings.piUpdateProgress.${progressPhase}`)}</p>
						<progress className="mt-2 h-1.5 w-full accent-[var(--color-accent)]" aria-label={t("settings.updatePi")} />
						{!!props.piUpdateLog?.length && (
							<div className="mt-2 space-y-1 text-caption text-muted-foreground">
								{props.piUpdateLog.map((line, index) => (
									<p key={`${index}:${line}`} className="truncate" title={line}>
										{line}
									</p>
								))}
							</div>
						)}
					</div>
				)}
				{piUpdateNotice && !updating && (
					<div className="mt-3 rounded-md border border-[var(--color-accent)]/40 bg-[var(--color-accent)]/10 px-3 py-2 text-caption text-text-primary">
						{t("settings.piUpdateAvailableDetail", {
							current: piUpdateNotice.currentVersion ?? t("common.unknown"),
							latest: piUpdateNotice.latestVersion,
						})}
					</div>
				)}
				{piUpdateStatus?.error && (
					<p role="alert" className="mt-3 text-caption text-destructive">
						{t("settings.piUpdateFailed", { error: piUpdateStatus.error })}
					</p>
				)}
				{props.piUpdateResult && (
					<p role={props.piUpdateResult.failed ? "alert" : "status"} className="mt-3 text-caption text-text-primary">
						{t(props.piUpdateResult.failed ? "settings.piUpdateFailedBrief" : props.piUpdateResult.updated ? "settings.piUpdateDone" : "settings.piUpdateChecked")}
					</p>
				)}
			</SettingsSection>

			{!waitingForEdition && <ResourceUpdatesPanel managed={props.appInfo.managedDistribution} registry={props.draft.pluginRegistry ?? "npm"} onRegistryChange={props.onRegistryChange} />}

			<SettingsSection title={t("settings.sectionUpdates")}>
				{waitingForEdition ? (
					<p className="text-caption text-muted-foreground">{t("common.loading")}</p>
				) : props.appInfo.managedDistribution ? (
					<div className="flex flex-wrap items-center justify-between gap-3">
						<div>
							<strong>{t("settings.managedShellBuild", { version: props.appInfo.version })}</strong>
							<p className="text-caption text-muted-foreground">{t("settings.managedShellUpdateDesc")}</p>
						</div>
						<div className="flex flex-wrap gap-2">
							{props.appInfo.localReleaseDirectory && (
								<Button
									variant="secondary"
									onClick={() => {
										setReleaseError(null);
										void desktopApi.files.openFileManager(props.appInfo.localReleaseDirectory!).catch(() => setReleaseError("local"));
									}}
								>
									{t("settings.localReleaseHistory")}
								</Button>
							)}
							{props.appInfo.releasesUrl && (
								<Button
									variant="secondary"
									onClick={() => {
										setReleaseError(null);
										void desktopApi.app.openExternal(props.appInfo.releasesUrl, true).catch(() => setReleaseError("remote"));
									}}
								>
									{t("settings.managedShellReleases")}
								</Button>
							)}
						</div>
						{releaseError && (
							<p role="alert" className="w-full text-caption text-destructive">
								{t(releaseError === "local" ? "settings.localReleaseHistoryError" : "settings.managedShellReleasesError")}
							</p>
						)}
					</div>
				) : (
					<>
						<AppUpdateCard
							appVersion={props.appInfo.version}
							platform={props.appInfo.platform}
							releasesUrl={props.appInfo.releasesUrl}
							installationType={props.draft.installationType}
							updateSource={props.draft.updateSource}
							checking={props.updateChecking}
							onCheckUpdate={props.onCheckUpdate}
							onDownloadUpdate={props.onDownloadUpdate}
							onInstallUpdate={props.onInstallUpdate}
						/>
						{props.appInfo.platform === "darwin" ? (
							<p className="px-0.5 text-caption text-muted-foreground">{t("settings.macManualUpdateDesc")}</p>
						) : (
							<SettingSwitchRow anchor="dev-auto-download-updates" title={t("settings.autoDownloadUpdates")} description={t("settings.autoDownloadUpdatesDesc")} checked={props.draft.autoDownloadUpdates !== false} onChange={(checked) => props.updateDraft({ autoDownloadUpdates: checked })} />
						)}
						<UpdateSourceSetting draft={props.draft} updateDraft={props.updateDraft} />
					</>
				)}
			</SettingsSection>
		</div>
	);
}
