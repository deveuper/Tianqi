import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { useSetAtom } from "jotai";
import { AlertCircle, ArrowDownToLine, Cpu, FolderOpen, LoaderCircle, Pause, Play, Plus, RefreshCw, Server, Sparkles, Trash2, Upload } from "lucide-react";
import type { LocalModelEngine, LocalModelParameters, LocalModelProfile, LocalRuntimeInstallation } from "../../../../../shared/types/localModels";
import { openSettingsAtom } from "../../../atoms";
import { t, type TranslationKey } from "../../../i18n";
import type { LocalModelsController } from "../../../hooks/useLocalModels";
import { Button } from "../../ui-shadcn/button";
import { Checkbox } from "../../ui-shadcn/checkbox";
import { Input } from "../../ui-shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "../../ui-shadcn/alert-dialog";
import { SettingRow } from "./SettingRows";
import { SettingsSection } from "./SettingsStorageTab";
import { LOCAL_PROVIDER_PRESET_IDS, localProviderSettingsFocus } from "./localModelsNavigation";

const ENGINE_LABEL_KEYS: Record<LocalModelEngine, TranslationKey> = {
	llamacpp: "localModels.engine.llamacpp",
	ollama: "localModels.engine.ollama",
	lmstudio: "localModels.engine.lmstudio",
	openai: "localModels.engine.openai",
};

const SOURCE_LABEL_KEYS: Record<LocalRuntimeInstallation["source"], TranslationKey> = {
	path: "localModels.source.path",
	common: "localModels.source.common",
	managed: "localModels.source.managed",
	manual: "localModels.source.manual",
};

const engineLabel = (engine: LocalModelEngine) => t(ENGINE_LABEL_KEYS[engine]);
const DEFAULT_PORTS: Record<LocalModelEngine, number> = { llamacpp: 8080, ollama: 11434, lmstudio: 1234, openai: 1234 };

function makeProfile(installation: LocalRuntimeInstallation): LocalModelProfile {
	const port = DEFAULT_PORTS[installation.engine];
	return {
		id: crypto.randomUUID(),
		name: engineLabel(installation.engine),
		engine: installation.engine,
		executablePath: installation.executablePath,
		port,
		baseUrl: installation.engine === "lmstudio" || installation.engine === "openai" ? `http://127.0.0.1:${port}/v1` : undefined,
		parameters: {},
	};
}

function rangeControl(label: string, value: number, min: number, max: number, step: number, onChange: (value: number) => void) {
	return (
		<div className="flex min-w-0 items-center gap-3">
			<input type="range" min={min} max={max} step={step} value={value} onChange={(event) => onChange(Number(event.target.value))} className="min-w-0 flex-1 accent-[var(--color-accent)]" aria-label={label} />
			<span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">{value}</span>
		</div>
	);
}

/** Optional settings page for local model processes; all runtime actions go through the preload contract. */
export type LocalModelsTabHandle = {
	saveDraft: () => Promise<boolean>;
	discardDraft: () => void;
};

export const LocalModelsTab = forwardRef<LocalModelsTabHandle, { controller: LocalModelsController; onDirtyChange?: (dirty: boolean) => void }>(function LocalModelsTab(props, ref) {
	const local = props.controller;
	const openSettings = useSetAtom(openSettingsAtom);
	const profiles = local.state?.config.profiles ?? [];
	const [selectedProfileId, setSelectedProfileId] = useState("");
	const [pendingProfileId, setPendingProfileId] = useState<string | null>(null);
	const selectedProfile = profiles.find((item) => item.id === selectedProfileId) ?? profiles[0] ?? null;
	const [draft, setDraft] = useState<LocalModelProfile | null>(null);
	const [deleteProfile, setDeleteProfile] = useState<LocalModelProfile | null>(null);
	const [releaseTag, setReleaseTag] = useState("");
	const [releaseAsset, setReleaseAsset] = useState("");
	const lastSavedProfile = useRef("");
	const busy = local.operation !== null;
	const selectedRuntime = selectedProfile ? local.state?.runtimes.find((item) => item.profileId === selectedProfile.id) : undefined;
	const inspection = selectedProfile ? local.inspections[selectedProfile.id] : undefined;
	const capability = selectedProfile ? local.capabilities[selectedProfile.id] : undefined;
	const draftDirty = Boolean(draft && selectedProfile && JSON.stringify(draft) !== JSON.stringify(selectedProfile));

	useEffect(() => {
		if (!selectedProfile) {
			setDraft(null);
			lastSavedProfile.current = "";
			return;
		}
		if (draft?.id !== selectedProfile.id) {
			setDraft(selectedProfile);
			lastSavedProfile.current = JSON.stringify(selectedProfile);
			return;
		}
		const currentSaved = JSON.stringify(selectedProfile);
		if (!draftDirty && currentSaved !== lastSavedProfile.current) {
			setDraft(selectedProfile);
			lastSavedProfile.current = currentSaved;
		}
	}, [draft?.id, draftDirty, selectedProfile]);

	const selectedRelease = useMemo(() => local.releases.find((item) => item.tag === releaseTag) ?? local.releases[0], [local.releases, releaseTag]);
	const releaseAssets = selectedRelease?.assets ?? [];
	const selectedAsset = releaseAssets.find((asset) => asset.name === releaseAsset) ?? releaseAssets[0];
	const supported = (flag: string) => capability?.flags.includes(flag) ?? false;
	const updateDraft = (patch: Partial<LocalModelProfile>) => setDraft((current) => (current ? { ...current, ...patch } : current));
	const updateParameters = (patch: Partial<LocalModelParameters>) => setDraft((current) => (current ? { ...current, parameters: { ...current.parameters, ...patch } } : current));
	const requestProfileSelection = (profileId: string) => {
		if (profileId === selectedProfile?.id) return;
		if (draftDirty) setPendingProfileId(profileId);
		else setSelectedProfileId(profileId);
	};

	const addDetectedProfile = async (installation: LocalRuntimeInstallation) => {
		const next = makeProfile(installation);
		const result = await local.saveProfile(next);
		if (result.ok) requestProfileSelection(next.id);
	};
	const saveDraft = async () => {
		if (!draft) return true;
		const result = await local.saveProfile(draft);
		if (result.ok) {
			const saved = result.value.config.profiles.find((item) => item.id === draft.id) ?? draft;
			setDraft(saved);
			lastSavedProfile.current = JSON.stringify(saved);
		}
		return result.ok;
	};
	const discardDraft = () => {
		const saved = profiles.find((item) => item.id === (draft?.id ?? selectedProfileId)) ?? profiles[0] ?? null;
		setDraft(saved);
		lastSavedProfile.current = saved ? JSON.stringify(saved) : "";
	};
	useImperativeHandle(ref, () => ({ saveDraft, discardDraft }), [draft, local, profiles, selectedProfileId]);
	useEffect(() => props.onDirtyChange?.(draftDirty), [draftDirty, props.onDirtyChange]);
	const importBat = async () => {
		const path = await local.pickFile("bat");
		if (path) await local.readBat(path);
	};
	const chooseExecutable = async () => {
		const path = await local.pickFile("executable");
		if (path) await local.discover(path);
	};
	const chooseProfileExecutable = async () => {
		const path = await local.pickFile("executable");
		if (path) updateDraft({ executablePath: path });
	};
	const chooseModel = async () => {
		const path = await local.pickFile("model");
		if (path) updateDraft({ modelPath: path });
	};
	const chooseMmproj = async () => {
		const path = await local.pickFile("mmproj");
		if (path) updateDraft({ mmprojPath: path });
	};
	const connectPiProvider = () => {
		if (!selectedProfile) return;
		const target = localProviderSettingsFocus(selectedProfile);
		if (target) openSettings(target);
	};
	const removeSelectedProfile = async () => {
		if (!deleteProfile) return;
		const result = await local.removeProfile(deleteProfile.id);
		if (result.ok) {
			setSelectedProfileId("");
			setDraft(null);
		}
		setDeleteProfile(null);
	};
	const statusLabel = () => {
		if (!selectedRuntime) return t("localModels.statusUnknown");
		if (selectedRuntime.error) return t("localModels.statusError");
		if (selectedRuntime.state === "running") return selectedRuntime.owned ? t("localModels.statusManagedRunning") : t("localModels.statusExternalRunning");
		if (selectedRuntime.state === "starting") return t("localModels.statusStarting");
		if (selectedRuntime.state === "error") return t("localModels.statusError");
		if (!selectedRuntime.owned && (selectedProfile?.baseUrl || selectedProfile?.engine === "lmstudio" || selectedProfile?.engine === "openai")) return t("localModels.statusExternal");
		return t("localModels.statusStopped");
	};

	return (
		<div className="space-y-4">
			<SettingsSection title={t("localModels.title")} description={t("localModels.description")}>
				<div className="flex flex-wrap items-center justify-between gap-2 px-2 py-2">
					<div className="flex min-w-0 items-center gap-2 text-sm text-muted-foreground">
						<Cpu className="size-4 shrink-0" aria-hidden="true" />
						<span>{local.loading ? t("localModels.loading") : t("localModels.profileCount", { count: profiles.length })}</span>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.discover()}>
							<RefreshCw />
							{t("localModels.discover")}
						</Button>
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void chooseExecutable()}>
							<FolderOpen />
							{t("localModels.chooseRuntime")}
						</Button>
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void importBat()}>
							<Upload />
							{t("localModels.importBat")}
						</Button>
						{selectedProfile && LOCAL_PROVIDER_PRESET_IDS[selectedProfile.engine] && (
							<Button type="button" size="sm" variant="ghost" disabled={busy || draftDirty} onClick={connectPiProvider} title={t("localModels.addProviderHint")}>
								{t("localModels.addProvider")}
							</Button>
						)}
					</div>
				</div>
				{local.operation && (
					<div className="flex items-center justify-between gap-3 border-t border-border-subtle/60 px-3 py-2 text-xs text-muted-foreground">
						<span className="flex min-w-0 items-center gap-2">
							<LoaderCircle className="size-3.5 shrink-0 animate-pideck-spin" />
							{local.operation.label}
						</span>
						{local.operation.cancelId && (
							<Button type="button" size="xs" variant="ghost" onClick={() => void local.cancel()}>
								{t("localModels.cancel")}
							</Button>
						)}
					</div>
				)}
				{local.error && (
					<p role="alert" className="flex items-start gap-2 border-t border-border-subtle/60 px-3 py-2 text-xs text-destructive">
						<AlertCircle className="mt-0.5 size-3.5 shrink-0" />
						{local.error}
					</p>
				)}
				{local.refreshError && (
					<p role="alert" className="flex items-start gap-2 border-t border-border-subtle/60 px-3 py-2 text-xs text-destructive">
						<AlertCircle className="mt-0.5 size-3.5 shrink-0" />
						{t("localModels.refreshErrorPrefix", { message: local.refreshError })}
					</p>
				)}
				{local.notice && (
					<p role="status" className="border-t border-border-subtle/60 px-3 py-2 text-xs text-muted-foreground">
						{local.notice}
					</p>
				)}
			</SettingsSection>

			{profiles.length === 0 ? (
				<SettingsSection title={t("localModels.profiles")}>
					<div className="flex flex-wrap items-center justify-between gap-3 px-3 py-3">
						<div className="flex min-w-0 items-center gap-3">
							<Server className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
							<div className="min-w-0">
								<p className="text-sm font-medium">{t("localModels.emptyTitle")}</p>
								<p className="text-xs text-muted-foreground">{t("localModels.emptyDescription")}</p>
							</div>
						</div>
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.discover()}>
							<Plus />
							{t("localModels.discover")}
						</Button>
					</div>
				</SettingsSection>
			) : (
				<SettingsSection title={t("localModels.profiles")}>
					<div className="space-y-3 px-2 py-2">
						<div className="flex flex-wrap items-center gap-2">
							{profiles.map((item) => (
								<Button key={item.id} type="button" size="sm" variant={selectedProfile?.id === item.id ? "secondary" : "outline"} disabled={busy} onClick={() => requestProfileSelection(item.id)}>
									{item.name}
								</Button>
							))}
							{LOCAL_PROVIDER_PRESET_IDS[selectedProfile?.engine ?? "openai"] && (
								<Button type="button" size="sm" variant="ghost" disabled={busy || draftDirty} onClick={connectPiProvider} title={t("localModels.addProviderHint")}>
									{t("localModels.addProvider")}
								</Button>
							)}
						</div>
						{selectedProfile && draft && (
							<div className="rounded-md border border-border-subtle/70 bg-background/30 px-2">
								<SettingRow title={t("localModels.profileName")}>
									<Input value={draft.name} disabled={busy} onChange={(event) => updateDraft({ name: event.target.value })} />
								</SettingRow>
								<SettingRow title={t("localModels.engine")}>
									<span className="text-sm">{engineLabel(draft.engine)}</span>
								</SettingRow>
								<SettingRow
									title={t("localModels.serviceState")}
									description={
										!selectedProfile.executablePath && selectedProfile.engine === "llamacpp"
											? t("localModels.unknownPath")
											: selectedRuntime?.owned
												? t("localModels.managedByApp")
												: selectedProfile.baseUrl || selectedProfile.engine === "lmstudio" || selectedProfile.engine === "openai"
													? t("localModels.managedExternally")
													: undefined
									}
								>
									<span className="text-sm font-medium">{statusLabel()}</span>
								</SettingRow>
								{selectedRuntime?.endpoint && (
									<SettingRow title={t("localModels.endpoint")}>
										<span className="truncate font-mono text-xs text-muted-foreground" title={selectedRuntime.endpoint}>
											{selectedRuntime.endpoint}
										</span>
									</SettingRow>
								)}
								<SettingRow title={t("localModels.executablePath")} stacked>
									<div className="flex gap-2">
										<Input value={draft.executablePath ?? ""} readOnly placeholder={t("localModels.unknownPath")} className="font-mono text-xs" />
										<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void chooseProfileExecutable()}>
											<FolderOpen />
											{t("localModels.browse")}
										</Button>
									</div>
								</SettingRow>
								<SettingRow title={t("localModels.port")}>
									<Input type="number" min={1} max={65535} value={draft.port} disabled={busy} onChange={(event) => updateDraft({ port: Number(event.target.value) })} />
								</SettingRow>
								{draft.engine === "lmstudio" && (
									<SettingRow title={t("localModels.headlessMode")} description={t("localModels.headlessDesc")}>
										<label className="flex items-center gap-2 text-sm">
											<Checkbox checked={draft.lmstudioMode === "headless"} disabled={busy || Boolean(selectedRuntime?.owned)} onCheckedChange={(checked) => updateDraft({ lmstudioMode: checked ? "headless" : "external", baseUrl: checked ? undefined : `http://127.0.0.1:${draft.port}/v1` })} />
											{t("localModels.enable")}
										</label>
									</SettingRow>
								)}
								{draft.engine === "llamacpp" ? (
									<>
										<SettingRow title={t("localModels.launchMode")}>
											<Select
												value={draft.llamaMode ?? "single"}
												disabled={busy || Boolean(selectedRuntime?.owned)}
												onValueChange={(value) => {
													if (value === "single" || value === "router") updateDraft({ llamaMode: value });
												}}
											>
												<SelectTrigger>
													<SelectValue />
												</SelectTrigger>
												<SelectContent>
													<SelectItem value="single">{t("localModels.singleMode")}</SelectItem>
													<SelectItem value="router" disabled={!supported("--models-max") || (!supported("--models-dir") && !supported("--models-preset"))}>
														{t("localModels.routerMode")}
													</SelectItem>
												</SelectContent>
											</Select>
										</SettingRow>
										{draft.llamaMode === "router" ? (
											<>
												<SettingRow title={t("localModels.modelsDirectory")} description={t("localModels.routerDesc")} stacked>
													<Input value={draft.modelsDirectory ?? ""} disabled={busy} onChange={(event) => updateDraft({ modelsDirectory: event.target.value || undefined })} className="font-mono text-xs" />
												</SettingRow>
												<SettingRow title={t("localModels.modelsPreset")} description={t("localModels.routerPresetDesc")} stacked>
													<Input value={draft.modelsPresetPath ?? ""} disabled={busy} onChange={(event) => updateDraft({ modelsPresetPath: event.target.value || undefined })} className="font-mono text-xs" />
												</SettingRow>
												<SettingRow title={t("localModels.modelsMax")} description={t("localModels.modelsMaxDesc")}>
													<Input type="number" min={1} max={100} value={draft.maxLoadedModels ?? 1} disabled={busy} onChange={(event) => updateDraft({ maxLoadedModels: Number(event.target.value) })} />
												</SettingRow>
											</>
										) : (
											<>
												<SettingRow title={t("localModels.modelFile")} stacked>
													<div className="flex gap-2">
														<Input value={draft.modelPath ?? ""} readOnly placeholder={t("localModels.selectModelFile")} className="font-mono text-xs" />
														<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void chooseModel()}>
															<FolderOpen />
															{t("localModels.browse")}
														</Button>
													</div>
												</SettingRow>
												{(supported("--mmproj") || draft.mmprojPath) && (
													<SettingRow title={t("localModels.visionProjection")} stacked>
														<div className="flex gap-2">
															<Input value={draft.mmprojPath ?? ""} readOnly placeholder={t("localModels.optionalMmproj")} className="font-mono text-xs" />
															<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void chooseMmproj()}>
																<FolderOpen />
																{t("localModels.browse")}
															</Button>
														</div>
													</SettingRow>
												)}
											</>
										)}
										<SettingRow title={t("localModels.capabilities")} description={capability ? t("localModels.capabilitiesFound", { count: capability.flags.length }) : t("localModels.capabilitiesUnknown")}>
											<Button type="button" size="sm" variant="outline" disabled={busy || !draft.executablePath} onClick={() => void local.probe(draft)}>
												{t("localModels.probe")}
											</Button>
										</SettingRow>
										{supported("--ctx-size") && (
											<SettingRow title={t("localModels.contextSize")} description={t("localModels.contextSizeDesc")}>
												{rangeControl(t("localModels.contextSize"), draft.parameters.contextSize ?? 4096, 128, 131072, 512, (value) => updateParameters({ contextSize: value }))}
											</SettingRow>
										)}
										{supported("--gpu-layers") && <SettingRow title={t("localModels.gpuLayers")}>{rangeControl(t("localModels.gpuLayers"), draft.parameters.gpuLayers ?? 0, 0, 256, 1, (value) => updateParameters({ gpuLayers: value }))}</SettingRow>}
										{supported("--threads") && <SettingRow title={t("localModels.threads")}>{rangeControl(t("localModels.threads"), draft.parameters.threads ?? 4, 1, 64, 1, (value) => updateParameters({ threads: value }))}</SettingRow>}
										{supported("--temp") && <SettingRow title={t("localModels.temperature")}>{rangeControl(t("localModels.temperature"), draft.parameters.temperature ?? 0.7, 0, 2, 0.05, (value) => updateParameters({ temperature: value }))}</SettingRow>}
										{supported("--flash-attn") && (
											<SettingRow title={t("localModels.flashAttention")}>
												<label className="flex items-center justify-end gap-2 text-sm">
													<Checkbox checked={draft.parameters.flashAttention === "on"} disabled={busy} onCheckedChange={(checked) => updateParameters({ flashAttention: checked ? "on" : "off" })} />
													{t("localModels.enable")}
												</label>
											</SettingRow>
										)}
										{draft.llamaMode !== "router" && supported("--spec-type") && capability?.specTypes?.some((value) => value === "mtp" || value === "draft-mtp") && (
											<SettingRow title={t("localModels.mtp")} description={t("localModels.mtpDesc")}>
												<label className="flex items-center justify-end gap-2 text-sm">
													<Checkbox checked={draft.parameters.specType === "mtp"} disabled={busy} onCheckedChange={(checked) => updateParameters({ specType: checked ? "mtp" : "none" })} />
													{t("localModels.enable")}
												</label>
											</SettingRow>
										)}
										{supported("--reasoning-budget") && (
											<SettingRow title={t("localModels.thinkingBudget")} description={t("localModels.thinkingBudgetDesc")}>
												{rangeControl(t("localModels.thinkingBudget"), draft.parameters.reasoningBudget ?? 0, 0, 32768, 256, (value) => updateParameters({ reasoningBudget: value }))}
											</SettingRow>
										)}
									</>
								) : (
									<>
										<SettingRow title={t("localModels.endpointUrl")} stacked>
											<Input value={draft.baseUrl ?? ""} disabled={busy} onChange={(event) => updateDraft({ baseUrl: event.target.value })} placeholder={`http://127.0.0.1:${draft.port}/v1`} className="font-mono text-xs" />
										</SettingRow>
									</>
								)}
								{(draft.engine !== "llamacpp" || draft.llamaMode === "router") && (
									<>
										<SettingRow title={t("localModels.models")} description={inspection?.reachable ? t("localModels.modelCount", { count: inspection.models.length }) : t("localModels.inspectFirst")}>
											<Button type="button" size="sm" variant="outline" disabled={busy || draftDirty} onClick={() => void local.inspect(draft.id)}>
												{t("localModels.inspect")}
											</Button>
										</SettingRow>
										{inspection?.reachable && inspection.models.length > 0 && (
											<SettingRow title={t("localModels.selectedModel")}>
												<Select value={draft.modelId ?? ""} onValueChange={(modelId) => updateDraft({ modelId })}>
													<SelectTrigger className="w-full">
														<SelectValue placeholder={t("localModels.selectModel")} />
													</SelectTrigger>
													<SelectContent>
														{inspection.models.map((model) => (
															<SelectItem key={model.id} value={model.id}>
																{model.name}
																{model.vision ? ` · ${t("localModels.vision")}` : ""}
															</SelectItem>
														))}
													</SelectContent>
												</Select>
											</SettingRow>
										)}
										{draft.modelId &&
											inspection?.reachable &&
											(draft.engine === "ollama" || draft.engine === "lmstudio" || (draft.engine === "llamacpp" && draft.llamaMode === "router" && selectedRuntime?.owned)) &&
											(() => {
												const selectedModel = inspection.models.find((model) => model.id === draft.modelId);
												if (!selectedModel) return null;
												return (
													<SettingRow title={t("localModels.modelState")}>
														<div className="flex items-center justify-end gap-2">
															<span className="text-xs text-muted-foreground">{selectedModel.loaded === undefined ? t("localModels.modelUnknown") : selectedModel.loaded ? t("localModels.loaded") : t("localModels.notLoaded")}</span>
															{selectedModel.loaded !== undefined && (
																<Button type="button" size="sm" variant="outline" disabled={busy || draftDirty} onClick={() => void local.modelAction(draft.id, selectedModel.id, selectedModel.loaded ? "unload" : "load")}>
																	{selectedModel.loaded ? t("localModels.unload") : t("localModels.load")}
																</Button>
															)}
														</div>
													</SettingRow>
												);
											})()}
									</>
								)}
								<div className="flex flex-wrap justify-end gap-2 border-t border-border-subtle/60 py-2">
									{(selectedProfile.engine === "llamacpp" || selectedProfile.engine === "ollama" || (selectedProfile.engine === "lmstudio" && selectedProfile.lmstudioMode === "headless")) && !selectedProfile.baseUrl && !(selectedRuntime?.state === "running" && !selectedRuntime.owned) ? (
										selectedRuntime?.owned && selectedRuntime.state === "running" ? (
											<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.stop(selectedProfile.id)}>
												<Pause />
												{t("localModels.stop")}
											</Button>
										) : (
											<Button type="button" size="sm" disabled={busy || draftDirty} onClick={() => void local.start(selectedProfile.id)}>
												<Play />
												{selectedProfile.engine === "lmstudio" ? t("localModels.startHeadless") : t("localModels.start")}
											</Button>
										)
									) : (
										<Button type="button" size="sm" variant="outline" disabled={busy || draftDirty} onClick={() => void local.inspect(selectedProfile.id)}>
											<Server />
											{t("localModels.connect")}
										</Button>
									)}
									<Button type="button" size="sm" variant="outline" disabled={busy || !draftDirty} onClick={() => void saveDraft()}>
										{t("localModels.saveProfile")}
									</Button>
									<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDeleteProfile(selectedProfile)}>
										<Trash2 />
										{t("localModels.removeProfile")}
									</Button>
								</div>
							</div>
						)}
					</div>
				</SettingsSection>
			)}

			{local.installations.length > 0 && (
				<SettingsSection title={t("localModels.detectedRuntimes")}>
					<div className="divide-y divide-border-subtle/60 px-2">
						{local.installations.map((item) => {
							const alreadyAdded = profiles.some((profile) => profile.engine === item.engine && profile.executablePath === item.executablePath);
							return (
								<div key={`${item.engine}:${item.executablePath}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
									<span className="min-w-0 truncate font-mono text-xs" title={item.executablePath}>
										{engineLabel(item.engine)} · {item.executablePath} <span className="text-muted-foreground">({t(SOURCE_LABEL_KEYS[item.source])})</span>
									</span>
									<Button type="button" size="xs" variant="outline" disabled={busy || alreadyAdded} onClick={() => void addDetectedProfile(item)}>
										{alreadyAdded ? t("localModels.added") : t("localModels.addProfile")}
									</Button>
								</div>
							);
						})}
					</div>
				</SettingsSection>
			)}

			{local.installations.length === 0 && !local.loading && (
				<SettingsSection title={t("localModels.detectedRuntimes")}>
					<div className="flex items-center justify-between gap-3 px-3 py-2 text-sm text-muted-foreground">
						<span>{t("localModels.noRuntimeFound")}</span>
						<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.discover()}>
							<RefreshCw />
							{t("localModels.retry")}
						</Button>
					</div>
				</SettingsSection>
			)}

			{local.batImport && (
				<SettingsSection title={t("localModels.batPreview")}>
					<div className="space-y-2 px-3 py-2">
						<p className="text-sm">{t("localModels.batProfile", { name: local.batImport.profile.name })}</p>
						{local.batImport.warnings.map((warning) => (
							<p key={warning} className="text-xs text-muted-foreground">
								{warning}
							</p>
						))}
						<div className="flex justify-end gap-2">
							<Button type="button" size="sm" variant="ghost" disabled={busy} onClick={local.clearBatImport}>
								{t("common.cancel")}
							</Button>
							<Button
								type="button"
								size="sm"
								disabled={busy}
								onClick={async () => {
									const imported = local.batImport!.profile;
									const result = await local.saveProfile(imported);
									if (result.ok) {
										requestProfileSelection(imported.id);
										local.clearBatImport();
									}
								}}
							>
								{t("localModels.saveImportedProfile")}
							</Button>
						</div>
					</div>
				</SettingsSection>
			)}

			<SettingsSection title={t("localModels.runtimeUpdate")} description={t("localModels.runtimeUpdateDesc")}>
				<div className="space-y-2 px-2 py-2">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<span className="text-sm text-muted-foreground">{local.state?.config.managedRuntime?.current ? t("localModels.currentVersion", { version: local.state.config.managedRuntime.current }) : t("localModels.runtimeUnknown")}</span>
						<div className="flex gap-2">
							<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.loadReleases()}>
								<ArrowDownToLine />
								{t("localModels.checkReleases")}
							</Button>
							{local.state?.config.managedRuntime?.previous && (
								<Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void local.rollbackRuntime()}>
									{t("localModels.rollback")}
								</Button>
							)}
						</div>
					</div>
					{local.releases.length > 0 && (
						<div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
							<Select value={selectedRelease?.tag ?? ""} onValueChange={setReleaseTag}>
								<SelectTrigger>
									<SelectValue placeholder={t("localModels.chooseRelease")} />
								</SelectTrigger>
								<SelectContent>
									{local.releases.map((release) => (
										<SelectItem key={release.tag} value={release.tag}>
											{release.name || release.tag}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Select value={selectedAsset?.name ?? ""} onValueChange={setReleaseAsset}>
								<SelectTrigger>
									<SelectValue placeholder={t("localModels.chooseBuild")} />
								</SelectTrigger>
								<SelectContent>
									{releaseAssets.map((asset) => (
										<SelectItem key={asset.name} value={asset.name}>
											{asset.variant === "cuda" ? t("localModels.cudaBuild") : t("localModels.cpuBuild")} · {asset.name}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
							<Button type="button" disabled={busy || !selectedRelease || !selectedAsset} onClick={() => selectedRelease && selectedAsset && void local.installRuntime(selectedRelease.tag, selectedAsset.name)}>
								<Sparkles />
								{t("localModels.installUpdate")}
							</Button>
						</div>
					)}
				</div>
			</SettingsSection>

			<AlertDialog
				open={deleteProfile !== null}
				onOpenChange={(open) => {
					if (!open) setDeleteProfile(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("localModels.removeConfirmTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("localModels.removeConfirmDesc", { name: deleteProfile?.name ?? "" })}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction onClick={() => void removeSelectedProfile()}>{t("localModels.removeProfile")}</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			<AlertDialog
				open={pendingProfileId !== null}
				onOpenChange={(open) => {
					if (!open) setPendingProfileId(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>{t("localModels.switchProfileTitle")}</AlertDialogTitle>
						<AlertDialogDescription>{t("localModels.switchProfileDesc")}</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
						<AlertDialogAction
							className="bg-transparent text-foreground hover:bg-muted"
							onClick={(event) => {
								event.preventDefault();
								setSelectedProfileId(pendingProfileId!);
								setPendingProfileId(null);
								discardDraft();
							}}
						>
							{t("settings.discardChanges")}
						</AlertDialogAction>
						<AlertDialogAction
							onClick={async (event) => {
								event.preventDefault();
								if (await saveDraft()) {
									setSelectedProfileId(pendingProfileId!);
									setPendingProfileId(null);
								}
							}}
						>
							{t("common.save")}
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
});
