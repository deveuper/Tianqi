import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { ArrowUp, ArrowDown, Copy, MoreHorizontal, Plus, RefreshCw, SquarePen, Trash2 } from "lucide-react";
import { Button } from "../components/ui-shadcn/button";
import { Switch } from "../components/ui-shadcn/switch";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "../components/ui-shadcn/dropdown-menu";
import { t } from "../i18n";
import type { ModelItem, ModelsFile, ProviderConfig } from "./configTypes";
import type { FetchedModel, ConfigProxyMode, PiModelProbeKind, PiModelProbeResult } from "../../../shared/types/fetchedModel";
import { getHeaderValue, getProviderHeaders, setHeaderValue } from "./providerHeaders";
import { canConnectModelProvider, displayModelApiKey } from "../../../shared/localModelProviders";
import { ProviderPresetIcon } from "./ProviderPresetIcon";
import { PROVIDER_PRESETS } from "../../../shared/providerPresets";
import { ProviderConnectionForm } from "./ProviderConnectionForm";
import { AddProviderDialog, type ProviderDialogInitial } from "./AddProviderDialog";
import type { AddProviderDraft } from "./addProviderDraft";
import { applyProviderOrder } from "../utils/providerOrder";
import { CompactModelList } from "./CompactModelList";
import { FetchedModelCombobox } from "./FetchedModelCombobox";
import { buildModelsFromFetchedSelection } from "./modelsUtils";
import { desktopApi } from "../desktopApi";
import { showNotice } from "../utils/notice";
import { ProviderUsageInline } from "../components/app/ProviderUsageInline";
import { UsageQueryEntryButton } from "../components/app/UsageQueryEntryButton";
import { ProviderMigrationButton } from "./ProviderMigrationButton";
import { ConfigComboboxInput } from "./ConfigShared";
import { getUserAgentOptions } from "./userAgentPresets";
import { applyAdaptiveTemplateFill, applyModelPatches, computeModelSpecPatches, lookupModelSpecForProvider, mergeAdaptiveModelTemplate } from "../utils/modelSpecAutoFill";
import { ProviderLabelPreferences } from "./ProviderLabelPreferences";

function providerDialogInitial(provider: ProviderConfig | undefined, name: string): ProviderDialogInitial | undefined {
	return provider ? { name, baseUrl: provider.baseUrl ?? "", api: provider.api ?? "", apiKey: displayModelApiKey(provider.apiKey), apiKeyUrl: typeof provider.apiKeyUrl === "string" ? provider.apiKeyUrl : "", userAgent: getHeaderValue(provider.headers, "User-Agent"), compat: provider.compat, models: provider.models } : undefined;
}
export function ModelsTab(props: {
	data: ModelsFile;
	expandedProvider: string | null;
	/** 深链聚焦的供应商：展开由父级处理，这里负责滚动到卡片并短暂高亮。 */
	focusProvider?: string;
	/** 打开用量探针配置弹窗（卡头用量查询入口按钮 / 展开区明细失败态跳转用）。 */
	onOpenUsageProbeDialog: (providerName: string) => void;
	/** 新增供应商弹窗开关（由父级持有，确认/取消回调走 props）。 */
	addingProvider: boolean;
	localProviderPreset?: { id: string; baseUrl: string };
	/** 新增/编辑供应商页向设置窗口标题栏暴露的保存入口。 */
	providerPageSaveRef: MutableRefObject<(() => Promise<boolean>) | undefined>;
	onProviderDraftDirtyChange?: (dirty: boolean) => void;
	onTestModel?: (provider: string, modelId: string) => void;
	/** 编辑弹窗目标 provider key（修改名称按钮打开；null = 无编辑弹窗）。 */
	editingProvider: string | null;
	/** 用户隐藏的供应商 key 列表（模型页主列表过滤 + 底部已隐藏区展示）。 */
	hiddenProviders: string[];
	/** 切换供应商隐藏状态（父级持久化到 AppSettings.hiddenProviders）。 */
	onToggleHiddenProvider: (name: string) => void;
	/** 供应商卡片自定义顺序（父级持有并持久化到 AppSettings.providerOrder）。 */
	providerOrder?: string[];
	providerIcons?: Record<string, string>;
	onSaveProviderIcon?: (name: string, icon: string, oldName?: string) => void;
	/** 排序作用域：与认证页共享的并集顺序（由父级用 models.json + auth.json 算出）。 */
	providerOrderScope?: string[];
	/** 卡片重排回调：拖拽/上移下移算出新的完整顺序后交给父级持久化。 */
	onReorderProviders?: (nextOrder: string[]) => void;
	/** 清空自定义顺序（列表上方的「恢复默认顺序」）。 */
	onResetProviders?: () => void;
	/** 用户隐藏的模型标识列表（格式："provider/modelId"）。 */
	hiddenModels?: string[];
	/** 切换单个模型的隐藏状态（父级持久化到 AppSettings.hiddenModels）。 */
	onToggleHiddenModel?: (provider: string, modelId: string) => void;
	fetchingProvider: string | null;
	fetchedModels: Record<string, FetchedModel[]>;
	fetchModelsErrorByProvider: Record<string, string | undefined>;
	testingProvider: string | null;
	testResult: {
		providerName: string;
		success: boolean;
		model?: string;
		snippet?: string;
		tokens?: { input?: number; output?: number };
		latencyMs?: number;
		error?: string;
		requestUrl?: string;
		requestBody?: string;
	} | null;
	testModelIdByProvider: Record<string, string>;
	/** 每个 provider 的测试/拉取代理选择：follow=跟随全局，pi/desktop=强制走对应代理，off=强制直连。 */
	testProxyModeByProvider: Record<string, ConfigProxyMode>;
	saving: boolean;
	onToggleProvider: (name: string) => void;
	onStartAddProvider: () => void;
	onCancelAddProvider: () => void;
	/** 弹窗确认：携带完整草稿（名字 + 服务商字段），父级一步写入 modelsData。 */
	onConfirmAddProvider: (draft: AddProviderDraft) => Promise<boolean>;
	onStartEditProvider: (name: string) => void;
	onCancelEditProvider: () => void;
	/** 编辑弹窗确认：旧名 + 完整草稿（名字可改，走 rename 语义），父级写回 modelsData。 */
	onConfirmEditProvider: (oldName: string, draft: AddProviderDraft) => Promise<boolean>;
	onDeleteProvider: (name: string) => void;
	onDuplicateProvider: (name: string) => void;
	onDeleteProviders: (names: string[]) => void;
	onAddModel: (providerName: string) => void;
	onUpdateModel: (providerName: string, index: number, field: string, value: unknown) => void;
	onUpdateModelThinkingLevel: (providerName: string, index: number, key: "xhigh" | "max", value: "" | "xhigh" | "max") => void;
	/** 逐模型 User-Agent 覆盖（落到 provider.modelOverrides），可选。 */
	onUpdateModelUserAgent?: (providerName: string, index: number, value: string) => void;
	/** 读取某模型当前的 UA 覆盖值（可选；与上一个回调成对出现才渲染操作列的 UA 按钮）。 */
	getModelUserAgentOverride?: (providerName: string, index: number) => string;
	onDeleteModel: (providerName: string, index: number) => void;
	onDeleteModels: (providerName: string, indexes: number[]) => void;
	/** 重置为自适应：显式刷新 endpoint /models 后按模板清空并重填能力字段。 */
	onResetModel: (providerName: string, index: number) => void;
	/** 正在重置的模型行 key（`${providerName}-${index}`），null 表示无。 */
	resettingModelKey: string | null;
	onFetchModels: (providerName: string) => void;
	onTestProvider: (providerName: string) => void;
	onChangeTestModelId: (providerName: string, modelId: string) => void;
	onChangeTestProxyMode: (providerName: string, mode: ConfigProxyMode) => void;
	onClearTestResult: () => void;
	onSave: () => void;
	onChangeProvider: (name: string, field: string, value: unknown) => void;
}) {
	const initial = useMemo(() => (props.editingProvider ? providerDialogInitial(props.data.providers[props.editingProvider], props.editingProvider) : undefined), [props.editingProvider, props.data.providers]);
	const dataRef = useRef(props.data);
	dataRef.current = props.data;
	const names = applyProviderOrder(Object.keys(props.data.providers), props.providerOrder);
	const selected = props.expandedProvider && names.includes(props.expandedProvider) ? props.expandedProvider : names[0];
	const provider = props.data.providers[selected];
	const [fetchedSelection, setFetchedSelection] = useState<string[]>([]);
	const [addingFetched, setAddingFetched] = useState(false);
	const [discoveringIndex, setDiscoveringIndex] = useState<number | undefined>();
	const [capabilityTests, setCapabilityTests] = useState<Record<string, { pending: boolean; result?: PiModelProbeResult }>>({});
	const requestGeneration = useRef(0);
	const selectionRef = useRef(fetchedSelection);
	selectionRef.current = fetchedSelection;
	useEffect(() => {
		requestGeneration.current++;
		setFetchedSelection([]);
		setAddingFetched(false);
		setCapabilityTests({});
		setDiscoveringIndex(undefined);
	}, [selected, provider]);
	const testCapability = async (model: ModelItem, kind: PiModelProbeKind) => {
		const captured = provider;
		const generation = requestGeneration.current;
		const key = `${selected}/${model.id}:${kind}`;
		if (capabilityTests[key]?.pending) return;
		setCapabilityTests((state) => ({ ...state, [key]: { pending: true } }));
		const probe = kind === "image" ? { ...model, input: [...new Set([...(model.input ?? ["text"]), "image"])] } : kind === "reasoning" ? { ...model, reasoning: true } : model;
		try {
			const result = await desktopApi.config.testProvider(selected, model.id, { ...provider, models: [probe], compat: kind === "reasoning" ? { ...provider.compat, supportsReasoningEffort: true } : provider.compat }, displayModelApiKey(provider.apiKey), props.testProxyModeByProvider[selected] ?? "follow", kind);
			if (requestGeneration.current !== generation || dataRef.current.providers[selected] !== captured) return;
			setCapabilityTests((state) => ({ ...state, [key]: { pending: false, result } }));
		} catch (error) {
			if (requestGeneration.current !== generation || dataRef.current.providers[selected] !== captured) return;
			setCapabilityTests((state) => ({ ...state, [key]: { pending: false, result: { success: false, testKind: kind, error: String(error) } } }));
		}
	};
	const discoverModel = async (index: number, fetchListing = true) => {
		const captured = provider;
		const model = captured.models[index];
		if (!model?.id.trim()) return;
		const generation = requestGeneration.current;
		if (fetchListing) setDiscoveringIndex(index);
		try {
			let listing: FetchedModel | undefined;
			if (fetchListing && canConnectModelProvider(captured.baseUrl ?? "", captured.apiKey ?? "", captured.api ?? "")) {
				const headers = getProviderHeaders(captured.headers);
				const result = await desktopApi.config.fetchModels(captured.baseUrl ?? "", displayModelApiKey(captured.apiKey), captured.api, headers, props.testProxyModeByProvider[selected] ?? "follow");
				if (!result.success) throw new Error(result.error || t("config.providerModelDiscoverUnknown"));
				listing = result.models?.find((item) => item.id === model.id);
			}
			const spec = await lookupModelSpecForProvider(captured.baseUrl, () => desktopApi.projects.getModelSpec(selected, model.id, model.name, captured.baseUrl));
			if (requestGeneration.current !== generation || dataRef.current.providers[selected] !== captured) return;
			const effectiveApi = typeof model.api === "string" ? model.api : captured.api;
			const template = mergeAdaptiveModelTemplate(listing, spec, model.id, captured.baseUrl, effectiveApi);
			const next = fetchListing ? applyAdaptiveTemplateFill(model, template) : applyModelPatches(model, computeModelSpecPatches(model, spec, captured.baseUrl, effectiveApi));
			if (JSON.stringify(next) !== JSON.stringify(model)) props.onChangeProvider(selected, "models", captured.models.map((item, row) => row === index ? next : item));
			if (fetchListing) showNotice(template.thinkingLevelMap ? t("config.providerModelDiscoverDone") : t("config.providerModelDiscoverUnknown"), 4000);
		} catch (error) {
			if (requestGeneration.current === generation) showNotice(String(error), 5000, "error");
		} finally {
			if (requestGeneration.current === generation) setDiscoveringIndex(undefined);
		}
	};
	const icon = (name: string) => props.providerIcons?.[name] ?? PROVIDER_PRESETS.find((preset) => preset.id === name || preset.baseUrl === props.data.providers[name]?.baseUrl)?.icon ?? "server";
	const move = (direction: number) => {
		const index = names.indexOf(selected),
			target = index + direction;
		if (target < 0 || target >= names.length) return;
		const next = applyProviderOrder(props.providerOrderScope?.length ? props.providerOrderScope : names, props.providerOrder);
		const from = next.indexOf(selected),
			to = next.indexOf(names[target]);
		[next[from], next[to]] = [next[to], next[from]];
		props.onReorderProviders?.(next);
	};
	const addFetched = async () => {
		if (addingFetched) return;
		setAddingFetched(true);
		const captured = provider;
		const generation = requestGeneration.current;
		const selection = fetchedSelection;
		try {
			const models = buildModelsFromFetchedSelection(props.fetchedModels[selected] ?? [], fetchedSelection, captured.models);
			const enriched = await Promise.all(
				models.map(async (model) => {
					const spec = await lookupModelSpecForProvider(captured.baseUrl, () => desktopApi.projects.getModelSpec(selected, model.id, model.name, captured.baseUrl));
					return applyModelPatches(model, computeModelSpecPatches(model, spec, captured.baseUrl, captured.api));
				}),
			);
			// Never overwrite edits made while metadata is loading.
			if (requestGeneration.current !== generation || dataRef.current.providers[selected] !== captured) return;
			props.onChangeProvider(selected, "models", [...captured.models, ...enriched]);
			if (selectionRef.current === selection) setFetchedSelection([]);
		} catch (error) {
			if (requestGeneration.current === generation) showNotice(String(error), 5000, "error");
		} finally {
			if (requestGeneration.current === generation) setAddingFetched(false);
		}
	};
	if (props.addingProvider || props.editingProvider)
		return (
			<AddProviderDialog
				disabled={props.saving}
				key={props.editingProvider ?? "add"}
				mode={props.editingProvider ? "edit" : "add"}
				initial={initial}
				localPreset={props.addingProvider ? props.localProviderPreset : undefined}
				providerIcons={props.providerIcons}
				onSaveProviderIcon={props.onSaveProviderIcon}
				existingNames={props.editingProvider ? names.filter((name) => name !== props.editingProvider) : names}
				onBack={props.editingProvider ? props.onCancelEditProvider : props.onCancelAddProvider}
				onConfirm={props.editingProvider ? (draft) => props.onConfirmEditProvider(props.editingProvider!, draft) : props.onConfirmAddProvider}
				onRequestSave={(save) => {
					props.providerPageSaveRef.current = save;
				}}
				onDirtyChange={props.onProviderDraftDirtyChange}
			/>
		);
	return (
		<fieldset disabled={props.saving} className="flex min-h-0 flex-col gap-4" data-testid="provider-workspace">
			<ProviderLabelPreferences providers={Object.keys(props.data.providers)} />
			<div className="flex items-center justify-between gap-3">
				<span className="text-control text-muted-foreground">{t("config.count.providers", { count: names.length })}</span>
				<Button size="sm" variant="outline" onClick={props.onStartAddProvider}>
					<Plus size={14} />
					{t("config.addProvider")}
				</Button>
			</div>
			<div className="grid min-h-[400px] grid-cols-[190px_minmax(0,1fr)] overflow-hidden rounded-xl border border-border-subtle max-[850px]:grid-cols-[145px_minmax(0,1fr)]">
				<nav className="space-y-1 border-r border-border-subtle bg-muted/20 p-2" aria-label={t("config.nav.models")}>
					{names.map((name) => (
						<button
							key={name}
							type="button"
							data-provider-head=""
							className={`flex w-full items-center gap-2 rounded-lg p-2 text-left text-control hover:bg-muted ${name === selected ? "bg-muted" : ""}`}
							onClick={() => {
								props.onToggleProvider(name);
								setFetchedSelection([]);
							}}
						>
							<ProviderPresetIcon icon={icon(name)} colorKey={name} size={24} />
							<span className="min-w-0 flex-1 truncate">{name}</span>
							<span className={`size-1.5 rounded-full ${props.hiddenProviders.includes(name) ? "bg-muted-foreground/40" : "bg-emerald-500"}`} />
						</button>
					))}
				</nav>
				{!provider ? (
					<div className="grid place-items-center p-8 text-control text-muted-foreground">{t("config.emptyProviders")}</div>
				) : (
					<section key={selected} className="min-w-0 space-y-3 p-4" data-testid="provider-detail">
						<header className="flex items-center gap-2">
							<ProviderPresetIcon icon={icon(selected)} colorKey={selected} size={28} />
							<h3 className="min-w-0 flex-1 truncate text-base font-semibold">{selected}</h3>
							<ProviderUsageInline provider={selected} variant="row" />
							<Switch aria-label={t("common.enabled")} checked={!props.hiddenProviders.includes(selected)} onCheckedChange={() => props.onToggleHiddenProvider(selected)} />
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button size="icon-sm" variant="ghost" aria-label={t("common.edit")}>
										<MoreHorizontal size={16} />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									<DropdownMenuItem onSelect={() => props.onStartEditProvider(selected)}>
										<SquarePen size={14} />
										{t("common.edit")}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => props.onDuplicateProvider(selected)}>
										<Copy size={14} />
										{t("common.copy")}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => move(-1)}>
										<ArrowUp size={14} />
										{t("config.moveProviderUp")}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => move(1)}>
										<ArrowDown size={14} />
										{t("config.moveProviderDown")}
									</DropdownMenuItem>
									{props.onResetProviders && <DropdownMenuItem onSelect={props.onResetProviders}>{t("config.providerOrderReset")}</DropdownMenuItem>}
									<DropdownMenuItem onSelect={() => props.onDeleteProvider(selected)}>
										<Trash2 size={14} />
										{t("common.delete")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</header>
						<ProviderConnectionForm
							compact
							baseUrl={provider.baseUrl ?? ""}
							api={provider.api ?? ""}
							apiKey={displayModelApiKey(provider.apiKey)}
							apiKeyUrl={typeof provider.apiKeyUrl === "string" ? provider.apiKeyUrl : ""}
							userAgent={getHeaderValue(provider.headers, "User-Agent")}
							onChangeBaseUrl={(value) => props.onChangeProvider(selected, "baseUrl", value)}
							onChangeApi={(value) => props.onChangeProvider(selected, "api", value)}
							onChangeApiKey={(value) => props.onChangeProvider(selected, "apiKey", value)}
							onChangeApiKeyUrl={(value) => props.onChangeProvider(selected, "apiKeyUrl", value)}
							onChangeUserAgent={(value) => props.onChangeProvider(selected, "headers", setHeaderValue(provider.headers, "User-Agent", value))}
							compat={{ supportsDeveloperRole: false, ...provider.compat }}
							onChangeCompat={(next) => props.onChangeProvider(selected, "compat", next)}
							testModelId={props.testModelIdByProvider[selected] ?? ""}
							onChangeTestModelId={(id) => props.onChangeTestModelId(selected, id)}
							firstModelId={provider.models[0]?.id}
							testing={props.testingProvider === selected}
							onTest={() => props.onTestProvider(selected)}
							onClearTestResult={props.onClearTestResult}
							testProxyMode={props.testProxyModeByProvider[selected] ?? "follow"}
							onChangeTestProxyMode={(mode) => props.onChangeTestProxyMode(selected, mode)}
							testResult={props.testResult?.providerName === selected ? props.testResult : null}
							testHint={null}
							advancedHint={
								<div className="flex items-center gap-2">
									<ProviderMigrationButton direction="pi-to-dsh" provider={selected} />
									<UsageQueryEntryButton provider={selected} onOpen={() => props.onOpenUsageProbeDialog(selected)} />
								</div>
							}
						/>
						<div className="flex items-center justify-between gap-2">
							<span className="text-control font-medium">{t("config.nav.models")}</span>
							<div className="flex gap-1">
								<Button size="sm" variant="ghost" onClick={() => props.onFetchModels(selected)} disabled={props.fetchingProvider === selected}>
									<RefreshCw size={14} className={props.fetchingProvider === selected ? "animate-pideck-spin" : ""} />
									{t("config.fetchModels")}
								</Button>
								<Button size="sm" variant="ghost" onClick={() => props.onAddModel(selected)}>
									<Plus size={14} />
									{t("config.addModelManual")}
								</Button>
							</div>
						</div>
						{props.fetchModelsErrorByProvider[selected] && (
							<p role="alert" className="text-control text-destructive">
								{props.fetchModelsErrorByProvider[selected]}
							</p>
						)}
						{(props.fetchedModels[selected]?.length ?? 0) > 0 && (
							<div className="flex items-center gap-2">
								<div className="min-w-0 flex-1">
									<FetchedModelCombobox models={props.fetchedModels[selected]} value={fetchedSelection} existingModelIds={provider.models.map((model) => model.id)} onChange={setFetchedSelection} />
								</div>
								<Button size="sm" disabled={!fetchedSelection.length || addingFetched} onClick={() => void addFetched()}>
									{t("common.add")}
								</Button>
							</div>
						)}
						<CompactModelList
							key={selected}
							models={provider.models}
							api={provider.api ?? ""}
							onChange={(index, model) =>
								props.onChangeProvider(
									selected,
									"models",
									provider.models.map((current, i) => (i === index ? model : current)),
								)
							}
							onDelete={(index) => props.onDeleteModel(selected, index)}
							onReorder={(models) => props.onChangeProvider(selected, "models", models)}
							onTest={(index) => void testCapability(provider.models[index], "text")}
							onResetModel={(index) => props.onResetModel(selected, index)}
							onDiscoverModel={(index) => void discoverModel(index)}
							onModelIdentityBlur={(index) => void discoverModel(index, false)}
							resettingModelIndex={discoveringIndex ?? provider.models.findIndex((_, index) => props.resettingModelKey === `${selected}\u0000${index}`)}
							extraDetails={
								props.onUpdateModelUserAgent && props.getModelUserAgentOverride
									? (index) => (
											<label className="grid gap-1 text-control">
												{t("config.modelUserAgent")}
												<ConfigComboboxInput value={props.getModelUserAgentOverride!(selected, index)} options={getUserAgentOptions()} onChange={(value) => props.onUpdateModelUserAgent!(selected, index, value)} placeholder={t("config.modelUserAgentInherit")} />
											</label>
										)
									: undefined
							}
							detailsProps={(model) => ({ onTestCapability: testCapability, testDisabled: !canConnectModelProvider(provider.baseUrl ?? "", displayModelApiKey(provider.apiKey), provider.api ?? ""), tests: Object.fromEntries((["text", "image", "reasoning", "tool", "json"] as const).map((kind) => [kind, capabilityTests[`${selected}/${model.id}:${kind}`]])) })}
							isEnabled={(index) => !props.hiddenModels?.includes(`${selected}/${provider.models[index].id}`)}
							onToggleEnabled={props.onToggleHiddenModel ? (index) => props.onToggleHiddenModel!(selected, provider.models[index].id) : undefined}
						/>
					</section>
				)}
			</div>
		</fieldset>
	);
}
