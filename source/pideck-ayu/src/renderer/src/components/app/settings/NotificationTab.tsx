import { memo, useEffect, useRef, useState } from "react";
import { Play, Upload, Trash2 } from "lucide-react";
import { createDefaultSoundAlertSettings, DEFAULT_SOUND_BY_KIND, getSoundAlertVolume, SOUND_ALERT_PRESETS, parseSoundAlertRef, type AppSettings, type CustomSoundInfo, type SoundAlertKind, type SoundAlertSettings } from "../../../../../shared/types";
import { t } from "../../../i18n";
import { desktopApi } from "../../../desktopApi";
import { resolveSoundUrl } from "../../../utils/soundUrls";
import { Button } from "../../ui-shadcn/button";
import { Switch } from "../../ui-shadcn/switch";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { SettingsSection } from "./SettingsStorageTab";
import { DirtyMarker, SettingRow, SettingSwitchRow } from "./SettingRows";

type NotificationTabProps = {
	draft: AppSettings;
	updateDraft: (patch: Partial<AppSettings>) => void;
	/** 字段级脏检查（与其它 tab 同一 isDirty 回调），驱动标题旁黄点。 */
	isDirty?: (field: keyof AppSettings) => boolean;
};

/** 事件行：音效与绝对音量；未单独设置时继承默认音量。试听由 tab 统一管理。 */
function SoundEventRow(props: { kind: SoundAlertKind; settings: SoundAlertSettings; customSounds: CustomSoundInfo[]; isDirty: (field: keyof AppSettings) => boolean; onChange: (config: SoundAlertSettings[SoundAlertKind]) => void; onPreview: (kind: SoundAlertKind) => void }) {
	const { kind, settings } = props;
	const config = settings[kind];
	const isDirty = props.isDirty;
	const onChange = props.onChange;
	// 预设 + 自定义合成一个下拉：值分别为 preset id / custom:<file>
	const presetOptions = SOUND_ALERT_PRESETS.map((preset) => ({
		value: preset.id,
		label: t(preset.labelKey as Parameters<typeof t>[0]),
	}));
	const customOptions = props.customSounds.map((sound) => ({
		value: `custom:${sound.name}`,
		label: t("settings.sound.customOption", { name: sound.name }),
	}));
	const volume = getSoundAlertVolume(settings, kind);
	const disabled = !settings.enabled || !config.enabled;
	return (
		<SettingRow
			title={
				<span className="inline-flex items-center gap-1.5">
					<DirtyMarker dirty={isDirty("soundAlert")} label={t(`settings.sound.${kind}`)} />
					{t(`settings.sound.${kind}`)}
				</span>
			}
			description={t(`settings.sound.${kind}Desc`)}
			alignEnd={false}
			stacked
		>
			<div className="grid w-full min-w-0 gap-2">
				<div className="flex w-full min-w-0 items-center gap-2">
					<Switch checked={config.enabled} disabled={!settings.enabled} aria-label={t(`settings.sound.${kind}Enable`)} onCheckedChange={(value) => onChange({ ...config, enabled: value })} />
					<Select value={config.sound} disabled={!settings.enabled || !config.enabled} onValueChange={(value) => onChange({ ...config, sound: value })}>
						<SelectTrigger className="h-9 min-w-0 flex-1" aria-label={t(`settings.sound.${kind}`)}>
							<SelectValue placeholder={t("settings.sound.choose")} />
						</SelectTrigger>
						<SelectContent>
							<SelectGroup>
								<SelectLabel>{t("settings.sound.presetGroup")}</SelectLabel>
								{presetOptions.map((option) => (
									<SelectItem key={option.value} value={option.value}>
										{option.label}
									</SelectItem>
								))}
							</SelectGroup>
							{customOptions.length > 0 && (
								<SelectGroup>
									<SelectLabel>{t("settings.sound.customGroup")}</SelectLabel>
									{customOptions.map((option) => (
										<SelectItem key={option.value} value={option.value}>
											{option.label}
										</SelectItem>
									))}
								</SelectGroup>
							)}
						</SelectContent>
					</Select>
					<Button type="button" variant="outline" size="icon-sm" className="shrink-0" disabled={disabled} title={t(`settings.sound.${kind}Preview`)} aria-label={t(`settings.sound.${kind}Preview`)} onClick={() => props.onPreview(kind)}>
						<Play className="size-4" />
					</Button>
				</div>
				<div className="flex min-w-0 items-center gap-3">
					<input type="range" min="0" max="100" step="1" value={Math.round(volume * 100)} disabled={disabled} onChange={(event) => onChange({ ...config, volume: Number(event.target.value) / 100 })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={t(`settings.sound.${kind}Volume`)} />
					<span className="min-w-12 shrink-0 text-right font-brand text-sm text-muted-foreground tabular-nums">{Math.round(volume * 100)}%</span>
				</div>
				<div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
					<span className="text-xs text-muted-foreground">{config.volume === undefined ? t("settings.sound.inheritsDefault") : t("settings.sound.independentVolume")}</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={disabled || config.volume === undefined}
						aria-label={t(`settings.sound.${kind}UseDefault`)}
						onClick={() => {
							const { volume: _volume, ...inherited } = config;
							onChange(inherited);
						}}
					>
						{t("settings.sound.useDefault")}
					</Button>
				</div>
			</div>
		</SettingRow>
	);
}

/**
 * 设置弹框「通知设置」tab：系统通知开关（会话完成/Ask 提问/Agent 数量提醒，
 * 由常用设置迁入）+ 声音提醒（总开关 / 音量 / 三事件选音效 + 试听 / 自定义音频管理）。
 * 音效引用格式（预设 id / custom:<file>）与 shared/types/soundAlert.ts 一致。
 */
export const NotificationTab = memo(function NotificationTab(props: NotificationTabProps) {
	const { draft, updateDraft } = props;
	const isDirty = props.isDirty ?? (() => false);
	// 防御：旧缓存 settings 可能缺 soundAlert（主进程加载时会归一化，渲染层草稿兜底）
	const settings: SoundAlertSettings = draft.soundAlert ?? createDefaultSoundAlertSettings();
	const [customSounds, setCustomSounds] = useState<CustomSoundInfo[]>([]);
	const [importing, setImporting] = useState(false);
	const [importError, setImportError] = useState<string | null>(null);
	const previewAudioRef = useRef<HTMLAudioElement | null>(null);

	// One player for all rows: selecting another preview replaces the previous one.
	// Cleanup belongs to the tab, so leaving settings never leaves a sample playing.
	useEffect(
		() => () => {
			const audio = previewAudioRef.current;
			if (audio) {
				audio.pause();
				audio.src = "";
				previewAudioRef.current = null;
			}
		},
		[],
	);

	const preview = (kind: SoundAlertKind) => {
		try {
			const previous = previewAudioRef.current;
			previous?.pause();
			if (previous) previous.currentTime = 0;
			const volume = getSoundAlertVolume(settings, kind);
			const url = resolveSoundUrl(settings[kind].sound);
			if (!settings.enabled || !settings[kind].enabled || volume === 0 || !url) return;
			const audio = previous ?? new Audio();
			previewAudioRef.current = audio;
			audio.src = url;
			audio.volume = volume;
			void audio.play().catch(() => undefined);
		} catch {
			// A missing or unsupported custom file must not interrupt settings.
		}
	};

	// 进入本 tab 拉取自定义音频列表
	useEffect(() => {
		let alive = true;
		void desktopApi.sounds
			.listCustom()
			.then((list) => {
				if (alive) setCustomSounds(list);
			})
			.catch(() => undefined);
		return () => {
			alive = false;
		};
	}, []);

	const updateSound = (patch: Partial<SoundAlertSettings>) => updateDraft({ soundAlert: { ...settings, ...patch } });

	const updateEvent = (kind: SoundAlertKind, config: SoundAlertSettings[SoundAlertKind]) => updateSound({ [kind]: config });

	const onImport = async () => {
		setImporting(true);
		setImportError(null);
		try {
			const result = await desktopApi.sounds.importCustom();
			if (result.ok) {
				setCustomSounds((prev) => [...prev, result.info].sort((a, b) => a.name.localeCompare(b.name)));
			} else if (result.error !== "canceled") {
				setImportError(t(`settings.sound.importError.${result.error}` as Parameters<typeof t>[0]));
			}
		} finally {
			setImporting(false);
		}
	};

	const onRemove = async (name: string) => {
		const removed = await desktopApi.sounds.removeCustom(name).catch(() => false);
		if (!removed) return;
		setCustomSounds((prev) => prev.filter((sound) => sound.name !== name));
		// 正在使用被删文件的事件回落到默认预设，避免下次播放 404
		const next: SoundAlertSettings = { ...settings };
		for (const kind of ["done", "error", "waiting"] as const) {
			const ref = parseSoundAlertRef(next[kind].sound);
			if (ref?.kind === "custom" && ref.file === name) {
				// 回落到该事件的默认预设（不是空串：下拉 value 必须是合法选项，空串会失去选中态）
				next[kind] = { ...next[kind], sound: DEFAULT_SOUND_BY_KIND[kind] };
			}
		}
		updateSound(next);
	};

	return (
		<>
			{/* 系统通知（原常用设置「通知」区）：会话完成/Ask 提问/Agent 数量提醒三个独立开关 */}
			<SettingsSection title={t("settings.notificationSection")}>
				<SettingSwitchRow anchor="notification-enable" title={t("settings.enableNotifications")} checked={draft.enableNotifications} onChange={(checked) => updateDraft({ enableNotifications: checked })} />
				<SettingSwitchRow anchor="notification-ask" title={t("settings.askNotification")} description={t("settings.askNotificationDesc")} checked={draft.askNotificationEnabled} onChange={(checked) => updateDraft({ askNotificationEnabled: checked })} />
				<SettingSwitchRow anchor="notification-agent-count" title={t("settings.agentCountReminder")} description={t("settings.agentCountReminderDesc")} checked={draft.agentCountReminderEnabled} onChange={(checked) => updateDraft({ agentCountReminderEnabled: checked })} />
				<SettingSwitchRow anchor="notification-announcement" title={t("settings.announcementNotification")} description={t("settings.announcementNotificationDesc")} checked={draft.announcementNotificationEnabled} onChange={(checked) => updateDraft({ announcementNotificationEnabled: checked })} />
			</SettingsSection>

			<SettingsSection title={t("settings.sound.title")} description={t("settings.sound.sectionDesc")}>
				<SettingSwitchRow title={t("settings.sound.enabled")} description={t("settings.sound.enabledDesc")} checked={settings.enabled} dirty={isDirty("soundAlert")} onChange={(value) => updateSound({ enabled: value })} />
				<SettingRow
					title={
						<span className="inline-flex items-center gap-1.5">
							<DirtyMarker dirty={isDirty("soundAlert")} label={t("settings.sound.volume")} />
							{t("settings.sound.volume")}
						</span>
					}
					description={t("settings.sound.volumeDesc")}
					stacked
				>
					<div className="flex w-full items-center gap-3">
						<input type="range" min="0" max="100" step="1" value={Math.round(settings.volume * 100)} onChange={(event) => updateSound({ volume: Number(event.target.value) / 100 })} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={t("settings.sound.volume")} />
						<span className="min-w-12 shrink-0 text-right font-brand text-sm text-muted-foreground tabular-nums">{Math.round(settings.volume * 100)}%</span>
					</div>
				</SettingRow>
			</SettingsSection>

			{/* 三个事件行直接铺在 SettingsSection 外框里，不再套 SettingBox 内框。 */}
			<SettingsSection title={t("settings.sound.eventsTitle")} description={t("settings.sound.eventsDesc")}>
				{(["done", "error", "waiting"] as const).map((kind) => (
					<SoundEventRow key={kind} kind={kind} settings={settings} customSounds={customSounds} isDirty={isDirty} onChange={(config) => updateEvent(kind, config)} onPreview={preview} />
				))}
			</SettingsSection>

			<SettingsSection title={t("settings.sound.customTitle")} description={t("settings.sound.customDesc")}>
				<SettingRow title={t("settings.sound.import")} description={t("settings.sound.importDesc")}>
					<div className="flex items-center gap-2">
						{importError && <span className="text-xs text-destructive">{importError}</span>}
						<Button variant="outline" size="sm" disabled={importing} onClick={() => void onImport()}>
							<Upload className="size-4" />
							{importing ? t("settings.sound.importing") : t("settings.sound.import")}
						</Button>
					</div>
				</SettingRow>
				{customSounds.map((sound) => (
					<SettingRow key={sound.name} title={<span className="font-mono text-[13px]">{sound.name}</span>} description={`${(sound.size / 1024).toFixed(0)} KB`}>
						<Button variant="ghost" size="icon-sm" title={t("settings.sound.remove")} aria-label={t("settings.sound.remove")} onClick={() => void onRemove(sound.name)}>
							<Trash2 className="size-4" />
						</Button>
					</SettingRow>
				))}
				{customSounds.length === 0 && (
					<SettingRow title={t("settings.sound.noCustom")} description={t("settings.sound.noCustomDesc")}>
						<span />
					</SettingRow>
				)}
			</SettingsSection>
		</>
	);
});
