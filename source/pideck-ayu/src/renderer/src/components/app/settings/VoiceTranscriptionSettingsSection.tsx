import { forwardRef, useEffect, useImperativeHandle, useState } from "react";
import { DEFAULT_VOICE_TRANSCRIPTION_CONFIG } from "../../../../../shared/voiceTranscriptionConfig";
import type { LocalVoicePluginAction, LocalVoicePluginStatus, VoiceTranscriptionPublicConfig } from "../../../../../shared/types/voiceTranscription";
import { desktopApi } from "../../../desktopApi";
import { t } from "../../../i18n";
import { showNotice } from "../../../utils/notice";
import { Button } from "../../ui-shadcn/button";
import { Input } from "../../ui-shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { SettingsSection } from "./SettingsStorageTab";
import { SettingRow, SettingSwitchRow } from "./SettingRows";

const DEFAULT_CONFIG: VoiceTranscriptionPublicConfig = {
	...DEFAULT_VOICE_TRANSCRIPTION_CONFIG,
	hasApiKey: false,
};

/** Independent, main-owned transcription credentials and endpoint settings. */
export type VoiceTranscriptionSettingsHandle = { save: () => Promise<boolean>; reset: () => void };

export const VoiceTranscriptionSettingsSection = forwardRef<VoiceTranscriptionSettingsHandle, { onDirtyChange?: (dirty: boolean) => void }>(function VoiceTranscriptionSettingsSection(props, ref) {
	const [config, setConfig] = useState<VoiceTranscriptionPublicConfig>(DEFAULT_CONFIG);
	const [apiKey, setApiKey] = useState("");
	const [loading, setLoading] = useState(true);
	const [saving, setSaving] = useState(false);
	const [localStatus, setLocalStatus] = useState<LocalVoicePluginStatus | null>(null);
	const [savedConfig, setSavedConfig] = useState(DEFAULT_CONFIG);
	const dirty = !loading && (JSON.stringify(config) !== JSON.stringify(savedConfig) || Boolean(apiKey));
	const modelDraftChanged = config.localModel !== savedConfig.localModel || config.localModelPath !== savedConfig.localModelPath || config.localTokensPath !== savedConfig.localTokensPath;
	useEffect(() => {
		props.onDirtyChange?.(dirty);
	}, [dirty, props.onDirtyChange]);

	useEffect(() => {
		let active = true;
		void desktopApi.voiceTranscription
			.getConfig()
			.then((next) => {
				if (active) {
					setConfig(next);
					setSavedConfig(next);
				}
			})
			.catch(() => {
				if (active) showNotice(t("voice.settings.loadFailed"), 4000);
			})
			.finally(() => {
				if (active) setLoading(false);
			});
		return () => {
			active = false;
		};
	}, []);

	useEffect(() => {
		let active = true;
		const refresh = () =>
			void desktopApi.voiceTranscription
				.getLocalStatus()
				.then((status) => {
					if (!active) return;
					setLocalStatus(status);
					if (!status.busy) window.dispatchEvent(new Event("piagent:voice-config-changed"));
				})
				.catch(() => {
					if (active) showNotice(t("voice.settings.loadFailed"), 4000);
				});
		refresh();
		const timer = localStatus?.busy ? setInterval(refresh, 750) : undefined;
		return () => {
			active = false;
			if (timer) clearInterval(timer);
		};
	}, [localStatus?.busy]);

	const save = async (clearApiKey = false) => {
		if (saving) return false;
		setSaving(true);
		try {
			const result = await desktopApi.voiceTranscription.saveConfig({
				backend: config.backend ?? "remote",
				localEnabled: config.localEnabled ?? true,
				localModel: config.localModel ?? "int8",
				localModelPath: config.localModelPath ?? "",
				localTokensPath: config.localTokensPath ?? "",
				baseUrl: config.baseUrl,
				model: config.model,
				language: config.language,
				...(!clearApiKey && apiKey.trim() ? { apiKey } : {}),
				...(clearApiKey ? { clearApiKey: true } : {}),
			});
			if (!result.ok) {
				showNotice(t(`voice.settings.error.${result.error}`), 4000);
				return false;
			}
			setConfig(result.config);
			setSavedConfig(result.config);
			setApiKey("");
			showNotice(t(clearApiKey ? "voice.settings.keyCleared" : "voice.settings.saved"), 3000);
			window.dispatchEvent(new Event("piagent:voice-config-changed"));
			return true;
		} catch {
			showNotice(t("voice.settings.error.saveFailed"), 4000);
			return false;
		} finally {
			setSaving(false);
		}
	};
	useImperativeHandle(ref, () => ({
		save: () => (dirty ? save() : Promise.resolve(true)),
		reset: () => {
			setConfig(savedConfig);
			setApiKey("");
		},
	}));

	const manage = async (action: LocalVoicePluginAction) => {
		try {
			if (action !== "cancel" && action !== "uninstall" && !(await save())) return;
			setLocalStatus(await desktopApi.voiceTranscription.manageLocal(action));
			window.dispatchEvent(new Event("piagent:voice-config-changed"));
		} catch {
			showNotice(t("voice.local.error.installFailed"), 4000);
		}
	};
	const disabled = loading || saving || localStatus?.busy;

	return (
		<SettingsSection id="settings-section-voice-input" title={t("settings.search.voice")} description={t("voice.settings.description")}>
			<SettingRow title={t("voice.local.backend")} alignEnd={false}>
				<Select value={config.backend ?? "remote"} disabled={disabled} onValueChange={(value) => setConfig((current) => ({ ...current, backend: value === "local" ? "local" : "remote" }))}>
					<SelectTrigger className="w-full" aria-label={t("voice.local.backend")}>
						<SelectValue />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="remote">{t("voice.local.remote")}</SelectItem>
						<SelectItem value="local">{t("voice.local.local")}</SelectItem>
					</SelectContent>
				</Select>
			</SettingRow>
			{config.backend === "local" ? (
				<>
					<SettingSwitchRow title={t("voice.local.enabled")} description={t("voice.local.privacy")} disabled={disabled} checked={config.localEnabled !== false} onChange={(checked) => setConfig((current) => ({ ...current, localEnabled: checked }))} />
					<SettingRow title={t("voice.settings.model")} alignEnd={false}>
						<Select
							value={config.localModel ?? "int8"}
							disabled={disabled}
							onValueChange={(value) => {
								if (value === "int8" || value === "fp32" || value === "custom") setConfig((current) => ({ ...current, localModel: value }));
							}}
						>
							<SelectTrigger className="w-full" aria-label={t("voice.settings.model")}>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								<SelectItem value="int8">SenseVoiceSmall INT8 · 239 MB</SelectItem>
								<SelectItem value="fp32">SenseVoiceSmall FP32 · 938 MB</SelectItem>
								<SelectItem value="custom">{t("voice.local.custom")}</SelectItem>
							</SelectContent>
						</Select>
					</SettingRow>
					{config.localModel === "custom" ? (
						<>
							<SettingRow title={t("voice.local.modelPath")} alignEnd={false}>
								<Input value={config.localModelPath ?? ""} disabled={disabled} placeholder="F:\\Models\\SenseVoice\\model.onnx" onChange={(event) => setConfig((current) => ({ ...current, localModelPath: event.target.value }))} />
							</SettingRow>
							<SettingRow title={t("voice.local.tokensPath")} alignEnd={false}>
								<Input value={config.localTokensPath ?? ""} disabled={disabled} placeholder="F:\\Models\\SenseVoice\\tokens.txt" onChange={(event) => setConfig((current) => ({ ...current, localTokensPath: event.target.value }))} />
							</SettingRow>
						</>
					) : null}
					<SettingRow title={t("voice.local.plugin")} description={localStatus?.modelDirectory} alignEnd={false}>
						<div className="space-y-2" aria-live="polite">
							<p className="text-control text-muted-foreground">
								{localStatus?.installed ? (modelDraftChanged ? t("voice.local.saveToCheck") : localStatus.ready ? t("voice.local.ready") : t("voice.local.modelMissing")) : t("voice.local.notInstalled")}
								{localStatus?.version ? ` · ${localStatus.version}` : ""}
							</p>
							{localStatus?.busy ? (
								<>
									<p className="text-control">
										{t("voice.local.preparing")} {localStatus.totalBytes > 0 ? `${(localStatus.downloadedBytes / 1_000_000).toFixed(1)} / ${(localStatus.totalBytes / 1_000_000).toFixed(1)} MB` : ""}
									</p>
									<progress className="w-full" max={localStatus.totalBytes || 1} value={localStatus.downloadedBytes} />
								</>
							) : null}
							{localStatus?.error ? <p className="text-control text-destructive">{t(`voice.local.error.${localStatus.error}`)}</p> : null}
							<div className="flex flex-wrap gap-2">
								{localStatus?.busy ? (
									<Button type="button" variant="outline" size="sm" onClick={() => void manage("cancel")}>
										{t("voice.local.cancel")}
									</Button>
								) : (
									<>
										{!localStatus?.installed ? (
											<Button type="button" size="sm" disabled={loading || saving} onClick={() => void manage("install")}>
												{t("voice.local.install")}
											</Button>
										) : (
											<>
												<Button type="button" variant="outline" size="sm" disabled={loading || saving} onClick={() => void manage("prepare")}>
													{t(config.localModel === "custom" ? "voice.local.checkModel" : "voice.local.download")}
												</Button>
												<Button type="button" variant="outline" size="sm" disabled={loading || saving} onClick={() => void manage("update")}>
													{t("voice.local.update")}
												</Button>
												<Button type="button" variant="outline" size="sm" disabled={loading || saving} onClick={() => void manage("uninstall")}>
													{t("voice.local.uninstall")}
												</Button>
											</>
										)}
									</>
								)}
							</div>
						</div>
					</SettingRow>
				</>
			) : (
				<>
					<SettingRow title={t("voice.settings.baseUrl")} alignEnd={false}>
						<Input value={config.baseUrl} disabled={loading || saving} onChange={(event) => setConfig((current) => ({ ...current, baseUrl: event.target.value }))} />
					</SettingRow>
					<SettingRow title={t("voice.settings.apiKey")} alignEnd={false}>
						<Input type="password" value={apiKey} disabled={loading || saving} placeholder={config.hasApiKey ? t("voice.settings.apiKeyConfigured") : t("voice.settings.apiKeyMissing")} autoComplete="off" onChange={(event) => setApiKey(event.target.value)} />
					</SettingRow>
					<SettingRow title={t("voice.settings.model")} alignEnd={false}>
						<Input value={config.model} disabled={loading || saving} onChange={(event) => setConfig((current) => ({ ...current, model: event.target.value }))} />
					</SettingRow>
				</>
			)}
			<SettingRow title={t("voice.settings.language")} description={t("voice.settings.languageDescription")} alignEnd={false}>
				<Input value={config.language} disabled={loading || saving} placeholder={t("voice.settings.languagePlaceholder")} onChange={(event) => setConfig((current) => ({ ...current, language: event.target.value }))} />
			</SettingRow>
			<SettingRow title={t("voice.settings.actions")}>
				<div className="flex items-center gap-2">
					{dirty ? <span className="text-control text-destructive">{t("voice.local.unsaved")}</span> : null}
					{config.hasApiKey && config.backend !== "local" ? (
						<Button type="button" variant="outline" size="sm" disabled={loading || saving} onClick={() => void save(true)}>
							{t("voice.settings.clearKey")}
						</Button>
					) : null}
					<Button type="button" size="sm" loading={saving} disabled={loading} onClick={() => void save(false)}>
						{t("voice.settings.save")}
					</Button>
				</div>
			</SettingRow>
		</SettingsSection>
	);
});
