import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../components/ui-shadcn/button";
import { Input } from "../components/ui-shadcn/input";
import { Label } from "../components/ui-shadcn/label";
import { t } from "../i18n";
import { isValidProviderName } from "../../../shared/providerName";
import { desktopApi } from "../desktopApi";
import { normalizeProviderApiKeyUrl } from "../../../shared/providerApiKeyUrl";
import { FetchedModelCombobox } from "./FetchedModelCombobox";
import { buildModelsFromFetchedSelection } from "./modelsUtils";
import { showNotice } from "../utils/notice";
import { ArrowLeft, Pencil, RefreshCw, Trash2, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui-shadcn/popover";
import type { FetchedModel, ConfigProxyMode, PiModelProbeKind, PiModelProbeResult } from "../../../shared/types/fetchedModel";
import type { ModelItem, ProviderCompat } from "./configTypes";
import { CompactModelList } from "./CompactModelList";
import { ProviderConnectionForm, type ProviderTestResult } from "./ProviderConnectionForm";
import { buildProviderConfigFromDraft, resolveInitialReasoningContentReplay, type AddProviderDraft } from "./addProviderDraft";
import { applyModelPatches, applyAdaptiveTemplateReset, applyAdaptiveTemplateFill, computeModelSpecPatches, lookupModelSpecForProvider, mergeAdaptiveModelTemplate } from "../utils/modelSpecAutoFill";
import { countSelectedModelIndexes, removeSelectedModelIndexes, toggleAllModelIndexes, toggleModelIndex } from "./modelBatchSelection";
import { canConnectModelProvider, displayModelApiKey, isLocalModelEndpoint } from "../../../shared/localModelProviders";
import { ConfigSelect } from "./ConfigShared";
import { ProviderPresetPicker } from "./ProviderPresetPicker";
import { ProviderPresetIcon } from "./ProviderPresetIcon";
import { ProviderModelDetails } from "./ProviderModelDetails";
import { MAGPIE_CLIENT, MAGPIE_URL, presetGatewayKey, PROVIDER_ICON_CHOICES, PROVIDER_PRESETS, type ProviderIconId, type ProviderPreset } from "../../../shared/providerPresets";

/**
 * 新增/编辑供应商页（Pi 模型页的「下一页」）：
 * - 新增：点「+ 添加供应商」进入，填名字 + 服务商配置 + 获取模型，一步加入；
 * - 编辑：卡片「修改名称」按钮进入，预填现有配置（名字可改，走 rename 语义），
 *   同时可重新拉取 /models 勾选保存模型。
 * 以整页形式呈现（非弹窗），左上角返回按钮回到模型列表；获取模型与配置在同一页内完成。
 * 草稿类型与草稿 → models.json 转换共用 config/addProviderDraft（单一来源，避免两处结构漂移）。
 */

/** 页面模式：add=新增空草稿；edit=预填现有 provider（含改名）。 */
export type ProviderDialogMode = "add" | "edit";

/** 编辑模式预填数据（现有 provider 配置）。 */
export type ProviderDialogInitial = {
	name: string;
	baseUrl?: string;
	api?: string;
	apiKey?: string;
	apiKeyUrl?: string;
	userAgent?: string;
	compat?: ProviderCompat;
	models?: ModelItem[];
};

export function AddProviderDialog(props: {
	mode: ProviderDialogMode;
	disabled?: boolean;
	/** edit 模式预填值（add 模式忽略）。 */
	initial?: ProviderDialogInitial;
	/** Explicit local runtime handoff: select this existing preset and override its base URL in the draft. */
	localPreset?: { id: string; baseUrl: string };
	/** 已存在的供应商名（防重名；edit 模式已排除自身）。 */
	existingNames: string[];
	/** 返回模型列表（页面左上角返回按钮）。 */
	onBack: () => void;
	/** 提交当前页草稿；页面状态由宿主在成功后切换回列表。 */
	onConfirm: (draft: AddProviderDraft) => Promise<boolean>;
	onDirtyChange?: (dirty: boolean) => void;
	providerIcons?: Record<string, string>;
	onSaveProviderIcon?: (name: string, icon: string, oldName?: string) => void;
	/** 设置窗口标题栏保存时触发当前页提交；由父级注入稳定的外部保存入口。 */
	onRequestSave?: (save: (() => Promise<boolean>) | undefined) => void;
}) {
	const [name, setName] = useState("");
	const [baseUrl, setBaseUrl] = useState("");
	const [api, setApi] = useState("");
	const [apiKey, setApiKey] = useState("");
	const [apiKeyUrl, setApiKeyUrl] = useState("");
	const [userAgent, setUserAgent] = useState("");
	const [selectedIcon, setSelectedIcon] = useState<ProviderIconId>("server");
	const [compat, setCompat] = useState<AddProviderDraft["compat"]>({
		supportsDeveloperRole: false,
		supportsReasoningEffort: undefined,
	});
	/** 页内维护的模型草稿：新增=空，编辑=现有模型；获取模型勾选后追加。 */
	const [models, setModels] = useState<ModelItem[]>([]);
	/** 正在重置为自适应的行 key（String(index)；与 ModelsTable 的默认 getRowKey 对齐）。 */
	const [resettingModelKey, setResettingModelKey] = useState<string | null>(null);
	/** 手动添加模型后待聚焦的新行 key，ModelsTable 聚焦完成后回调清空。 */
	const [pendingModelFocusKey, setPendingModelFocusKey] = useState<string | null>(null);
	/** 模型批量删除模式（与展开卡片同款勾选列 + 删除选中）。 */
	const [modelBatchMode, setModelBatchMode] = useState(false);
	const [selectedModelIndexes, setSelectedModelIndexes] = useState<Set<number>>(() => new Set());
	// 快速测试连接（草稿级：配置不落盘，走临时 agent 目录探针）
	const [testModelId, setTestModelId] = useState("");
	const [testProxyMode, setTestProxyMode] = useState<ConfigProxyMode>("follow");
	const [testing, setTesting] = useState(false);
	const [testResult, setTestResult] = useState<ProviderTestResult | null>(null);
	const [capabilityTests, setCapabilityTests] = useState<Record<string, { pending: boolean; result?: PiModelProbeResult }>>({});
	// ── 获取模型（/models）──
	const [fetching, setFetching] = useState(false);
	const [fetchError, setFetchError] = useState<string | null>(null);
	const [fetchedModels, setFetchedModels] = useState<FetchedModel[] | null>(null);
	const [selectedFetchedIds, setSelectedFetchedIds] = useState<string[]>([]);
	const [detailSelection, setDetailSelection] = useState("");
	const [fetchedModelDrafts, setFetchedModelDrafts] = useState<Record<string, ModelItem>>({});
	const [fetchedModelSources, setFetchedModelSources] = useState<Record<string, string>>({});
	const [savingSelectedModels, setSavingSelectedModels] = useState(false);
	const connectionRevision = useRef(0);
	const providerRevision = useRef(0);
	const modelDraftRevision = useRef(0);
	const savingSelectedModelsRef = useRef(false);
	const fetchedModelDraftsRef = useRef<Record<string, ModelItem>>({});
	const selectedFetchedIdsRef = useRef<string[]>([]);
	const detailSpecRequests = useRef(new Map<string, number>());
	const detailSelectionRef = useRef("");
	const modelsRef = useRef(models);
	const compatTouched = useRef(false);
	const appliedLocalPreset = useRef("");
	// A parent refresh is not a new edit. Keep its starting values and dirty baseline
	// until the user enters a different provider/mode or the editor remounts.
	const editSourceRef = useRef<{ mode: ProviderDialogMode; name?: string; initial?: ProviderDialogInitial; icon?: string } | undefined>(undefined);
	const editName = props.mode === "edit" ? props.initial?.name : undefined;
	if (!editSourceRef.current || editSourceRef.current.mode !== props.mode || editSourceRef.current.name !== editName) {
		editSourceRef.current = { mode: props.mode, name: editName, initial: props.mode === "edit" && props.initial ? structuredClone(props.initial) : undefined, icon: editName ? props.providerIcons?.[editName] : undefined };
	}
	const { initial: initialSnapshot, icon: initialIcon } = editSourceRef.current;

	// 每次进入页面重置草稿：add=空表单；edit=预填现有配置（含模型列表）
	useEffect(() => {
		modelsRef.current = models;
		const selected = detailSelectionRef.current;
		if (selected.startsWith("configured:") && !models.some((model) => model.id === selected.slice(11))) {
			detailSelectionRef.current = "";
			setDetailSelection("");
		}
	}, [models]);

	useEffect(() => {
		const initial = initialSnapshot;
		setName(initial?.name ?? "");
		setBaseUrl(initial?.baseUrl ?? "");
		setApi(initial?.api ?? "");
		setApiKey(displayModelApiKey(initial?.apiKey));
		setApiKeyUrl(initial?.apiKeyUrl ?? "");
		setUserAgent(initial?.userAgent ?? "");
		const savedIcon = initialIcon;
		setSelectedIcon(PROVIDER_ICON_CHOICES.includes(savedIcon as ProviderIconId) ? (savedIcon as ProviderIconId) : "server");
		setCompat({
			...(initial?.compat ?? {}),
			supportsDeveloperRole: initial?.compat?.supportsDeveloperRole ?? false,
			supportsReasoningEffort: initial?.compat?.supportsReasoningEffort,
			// 三态默认值统一由草稿域判定（见 resolveInitialReasoningContentReplay 注释）
			requiresReasoningContentOnAssistantMessages: resolveInitialReasoningContentReplay(initial),
			// strict 工具采样：文件里有显式表态就回显，未表态保持 undefined（下拉显示
			// 「跟随 pi 默认」）。不做自动推导——真实默认值随协议不同，猜错会让界面与
			// 线上行为不一致（见 configTypes.ProviderCompat.supportsStrictMode）。
			supportsStrictMode: initial?.compat?.supportsStrictMode,
		});
		compatTouched.current = false;
		setModels(initial?.models ? initial.models.map((model) => ({ ...model })) : []);
		setFetchedModels(null);
		setSelectedFetchedIds([]);
		setDetailSelection("");
		detailSelectionRef.current = "";
		setFetchedModelDrafts({});
		fetchedModelDraftsRef.current = {};
		setFetchedModelSources({});
		selectedFetchedIdsRef.current = [];
		detailSpecRequests.current.clear();
		connectionRevision.current++;
		providerRevision.current++;
		setFetching(false);
		setTesting(false);
		setFetchError(null);
		setModelBatchMode(false);
		setSelectedModelIndexes(new Set());
		setPendingModelFocusKey(null);
		setResettingModelKey(null);
		setTestModelId("");
		setTestResult(null);
		setCapabilityTests({});
		setSavingSelectedModels(false);
		savingSelectedModelsRef.current = false;
	}, [initialSnapshot, initialIcon, props.mode]);

	const draftSnapshot = JSON.stringify({ name, baseUrl, api, apiKey, apiKeyUrl, userAgent, selectedIcon, compat, models });
	const baselineSnapshot = JSON.stringify({
		name: initialSnapshot?.name ?? "",
		baseUrl: initialSnapshot?.baseUrl ?? "",
		api: initialSnapshot?.api ?? "",
		apiKey: displayModelApiKey(initialSnapshot?.apiKey),
		apiKeyUrl: initialSnapshot?.apiKeyUrl ?? "",
		userAgent: initialSnapshot?.userAgent ?? "",
		selectedIcon: PROVIDER_ICON_CHOICES.includes(initialIcon as ProviderIconId) ? initialIcon : "server",
		compat: {
			...(initialSnapshot?.compat ?? {}),
			supportsDeveloperRole: initialSnapshot?.compat?.supportsDeveloperRole ?? false,
			supportsReasoningEffort: initialSnapshot?.compat?.supportsReasoningEffort,
			requiresReasoningContentOnAssistantMessages: resolveInitialReasoningContentReplay(initialSnapshot),
			supportsStrictMode: initialSnapshot?.compat?.supportsStrictMode,
		},
		models: initialSnapshot?.models ?? [],
	});
	useEffect(() => {
		props.onDirtyChange?.(baselineSnapshot !== draftSnapshot);
	}, [baselineSnapshot, draftSnapshot, props.onDirtyChange]);

	const trimmedName = name.trim();
	const nameValid = isValidProviderName(trimmedName);
	const duplicate = trimmedName !== "" && props.existingNames.includes(trimmedName);
	const canConfirm = nameValid && !duplicate && (!apiKeyUrl.trim() || !!normalizeProviderApiKeyUrl(apiKeyUrl));
	const canConnect = canConnectModelProvider(baseUrl.trim(), apiKey, api);
	const connectionProxyMode = isLocalModelEndpoint(baseUrl.trim()) ? "off" : testProxyMode;
	const invalidateProviderRequests = () => {
		providerRevision.current++;
		detailSpecRequests.current.clear();
		savingSelectedModelsRef.current = false;
		setSavingSelectedModels(false);
		setResettingModelKey(null);
		setTesting(false);
		setTestResult(null);
		setCapabilityTests({});
	};
	const invalidateConnectionRequests = () => {
		connectionRevision.current++;
		setFetching(false);
		invalidateProviderRequests();
		setFetchedModels(null);
		setSelectedFetchedIds([]);
		selectedFetchedIdsRef.current = [];
		setDetailSelection("");
		detailSelectionRef.current = "";
		setFetchedModelDrafts({});
		fetchedModelDraftsRef.current = {};
		setFetchedModelSources({});
		setFetchError(null);
	};
	const changeConnectionField = (setter: (value: string) => void, value: string) => {
		invalidateConnectionRequests();
		setter(value);
	};
	const selectProviderPreset = (preset: ProviderPreset, baseUrlOverride?: string) => {
		const selectedBaseUrl = baseUrlOverride ?? preset.baseUrl;
		invalidateConnectionRequests();
		setApiKey((current) => presetGatewayKey(current, baseUrl, selectedBaseUrl));
		setName(preset.id);
		setBaseUrl(selectedBaseUrl);
		setApi(preset.api);
		setApiKeyUrl("");
		setSelectedIcon(PROVIDER_ICON_CHOICES.includes(preset.icon as ProviderIconId) ? (preset.icon as ProviderIconId) : "server");
		if (!compatTouched.current) {
			const presetCompat = { ...preset.compat, ...initialSnapshot?.compat };
			setCompat({ ...presetCompat, supportsDeveloperRole: presetCompat.supportsDeveloperRole ?? false, supportsReasoningEffort: presetCompat.supportsReasoningEffort });
		}
		// Model drafts remain editable. Never forward another preset’s secret to Magpie.
		const revision = connectionRevision.current;
		setFetching(true);
		void desktopApi.config
			.getProviderCatalog(selectedBaseUrl, preset.api)
			.then((catalog) => {
				if (revision !== connectionRevision.current) return;
				setFetchedModels(catalog.length ? catalog : null);
				setFetchedModelSources(Object.fromEntries(catalog.map((model) => [model.id, t("config.providerModelSourceCatalog")])));
			})
			.catch(() => {
				// An unavailable offline catalog still permits explicit /models discovery and manual entry.
			})
			.finally(() => {
				if (revision === connectionRevision.current) setFetching(false);
			});
	};
	useEffect(() => {
		const localPreset = props.mode === "add" ? props.localPreset : undefined;
		if (!localPreset) {
			appliedLocalPreset.current = "";
			return;
		}
		const key = `${localPreset.id}\0${localPreset.baseUrl}`;
		if (appliedLocalPreset.current === key) return;
		const preset = PROVIDER_PRESETS.find((item) => item.id === localPreset.id);
		if (!preset) return;
		appliedLocalPreset.current = key;
		selectProviderPreset(preset, localPreset.baseUrl);
	}, [props.localPreset, props.mode, selectProviderPreset]);
	const changeDetailSelection = (value: string) => {
		detailSelectionRef.current = value;
		setDetailSelection(value);
		if (value.startsWith("fetched:")) void loadFetchedModelSpec(value.slice(8));
	};
	const saveFetchedModelDraft = (id: string, model: ModelItem) => {
		modelDraftRevision.current++;
		setCapabilityTests({});
		fetchedModelDraftsRef.current = { ...fetchedModelDraftsRef.current, [id]: model };
		setFetchedModelDrafts(fetchedModelDraftsRef.current);
		setFetchedModelSources((previous) => ({ ...previous, [id]: [...new Set([...(previous[id] ?? t("config.providerModelSourceListing")).split(" · "), t("config.providerModelSourceManual")])].join(" · ") }));
	};
	const saveConfiguredModelDraft = (id: string, model: ModelItem) => {
		modelDraftRevision.current++;
		setCapabilityTests({});
		setModels((previous) => previous.map((item) => (item.id === id ? model : item)));
	};
	const selectFetchedModels = (ids: string[]) => {
		if (savingSelectedModelsRef.current) return;
		const previousIds = selectedFetchedIdsRef.current;
		const currentDetailId = detailSelectionRef.current.startsWith("fetched:") ? detailSelectionRef.current.slice(8) : "";
		selectedFetchedIdsRef.current = ids;
		setSelectedFetchedIds(ids);
		const selectedId = ids.find((id) => !previousIds.includes(id)) ?? (ids.includes(currentDetailId) ? currentDetailId : ids[0]);
		if (selectedId) {
			changeDetailSelection(`fetched:${selectedId}`);
		} else if (detailSelectionRef.current.startsWith("fetched:") && !ids.includes(detailSelectionRef.current.slice(8))) {
			changeDetailSelection("");
		}
	};
	const loadFetchedModelSpec = async (id: string) => {
		if (!fetchedModels || fetchedModelDraftsRef.current[id] || detailSpecRequests.current.has(id)) return;
		const fetched = fetchedModels.find((item) => item.id === id);
		if (!fetched) return;
		const requestRevision = providerRevision.current;
		detailSpecRequests.current.set(id, requestRevision);
		try {
			const spec = await lookupModelSpecForProvider(baseUrl.trim(), () => desktopApi.projects.getModelSpec(name.trim() || "draft", id, fetched.name, baseUrl.trim())).catch(() => null);
			if (requestRevision !== providerRevision.current || detailSelectionRef.current !== `fetched:${id}` || !selectedFetchedIdsRef.current.includes(id) || fetchedModelDraftsRef.current[id]) return;
			const base = buildModelsFromFetchedSelection([fetched], [id], [])[0] ?? { id, name: fetched.name ?? id };
			const updates = computeModelSpecPatches(base, spec, baseUrl.trim(), typeof base.api === "string" ? base.api : api);
			if (updates.length === 0) return;
			const enriched = applyModelPatches(base, updates);
			setFetchedModelDrafts((previous) => ({ ...previous, [id]: enriched }));
			fetchedModelDraftsRef.current = { ...fetchedModelDraftsRef.current, [id]: enriched };
			setFetchedModelSources((previous) => ({ ...previous, [id]: [...new Set([...(previous[id] ?? t("config.providerModelSourceListing")).split(" · "), t("config.providerModelSourceCatalog")])].join(" · ") }));
		} finally {
			if (detailSpecRequests.current.get(id) === requestRevision) detailSpecRequests.current.delete(id);
		}
	};

	/** 获取模型用当前草稿的 baseUrl/apiKey/api（不依赖已保存的 provider）。 */
	const handleFetchModels = async () => {
		if (!canConnect) {
			setFetchError(t("config.missingBaseUrlApiKey"));
			return;
		}
		setFetching(true);
		setFetchError(null);
		const requestRevision = connectionRevision.current;
		try {
			const result = await desktopApi.config.fetchModels(
				baseUrl.trim(),
				apiKey.trim(),
				api || undefined,
				userAgent.trim() ? { "User-Agent": userAgent.trim() } : undefined,
				// 「获取模型」必须带上代理选择：此前这里漏传 proxyMode，导致下拉框选了 pi/desktop
				// 代理也仍然走 follow（跟随全局开关）→ 全局关闭时直连→需要代理的网关直接 TLS 握手失败。
				// 同一个对话框里「测试连接」已正确接线，两个按钮共用同一个 testProxyMode。
				connectionProxyMode,
			);
			if (requestRevision !== connectionRevision.current) return;
			if (result.success && result.models) {
				setFetchedModels(result.models);
				setSelectedFetchedIds([]);
				selectedFetchedIdsRef.current = [];
				setFetchedModelDrafts({});
				fetchedModelDraftsRef.current = {};
				setFetchedModelSources(Object.fromEntries(result.models.map((model) => [model.id, t("config.providerModelSourceListing")])));
				setDetailSelection("");
				detailSelectionRef.current = "";
			} else {
				setFetchError(result.error ?? t("config.fetchModelsFailed"));
			}
		} catch (error) {
			if (requestRevision !== connectionRevision.current) return;
			setFetchError(error instanceof Error ? error.message : String(error));
		} finally {
			if (requestRevision === connectionRevision.current) setFetching(false);
		}
	};

	/**
	 * 把勾选的获取结果追加进模型草稿（跳过已存在的 id）。
	 * 与展开卡片保存勾选流程一致：listing 已带容量的字段直接写入，
	 * 其余空字段再按 pi-ai 目录补全（getModelSpec），仍缺则保持空，不写猜测值。
	 */
	const saveSelectedFetched = async () => {
		if (!fetchedModels || selectedFetchedIds.length === 0 || savingSelectedModelsRef.current) return;
		savingSelectedModelsRef.current = true;
		setSavingSelectedModels(true);
		const baseModels = buildModelsFromFetchedSelection(fetchedModels, selectedFetchedIds, models);
		if (baseModels.length === 0) {
			showNotice(t("config.modelsAlreadyConfigured"));
			savingSelectedModelsRef.current = false;
			setSavingSelectedModels(false);
			return;
		}
		const requestRevision = providerRevision.current;
		const draftRevision = modelDraftRevision.current;
		try {
			const pendingModels = baseModels.filter((model) => !fetchedModelDraftsRef.current[model.id]);
			const results = await Promise.all(pendingModels.map((model) => lookupModelSpecForProvider(baseUrl.trim(), () => desktopApi.projects.getModelSpec(name.trim() || "draft", model.id, model.name, baseUrl.trim())).catch(() => null)));
			if (requestRevision !== providerRevision.current) return;
			if (draftRevision !== modelDraftRevision.current) {
				showNotice(t("config.providerModelDraftChangedDuringSave"));
				return;
			}
			let filledCount = 0;
			const newModels = baseModels.map((model) => {
				const draft = fetchedModelDraftsRef.current[model.id];
				if (draft) return draft;
				const resultIndex = pendingModels.findIndex((pending) => pending.id === model.id);
				const updates = computeModelSpecPatches(model, results[resultIndex], baseUrl.trim(), typeof model.api === "string" ? model.api : api);
				if (updates.length > 0) filledCount++;
				return updates.length > 0 ? applyModelPatches(model, updates) : model;
			});
			setModels((previous) => {
				const existingIds = new Set(previous.map((model) => model.id));
				return [...previous, ...newModels.filter((model) => !existingIds.has(model.id))];
			});
			const firstSavedId = newModels[0]?.id;
			if (firstSavedId) changeDetailSelection(`configured:${firstSavedId}`);
			setSelectedFetchedIds([]);
			selectedFetchedIdsRef.current = [];
			setFetchedModelDrafts((previous) => {
				const remaining = { ...previous };
				for (const model of newModels) delete remaining[model.id];
				fetchedModelDraftsRef.current = remaining;
				return remaining;
			});
			showNotice(filledCount > 0 ? t("config.modelsSavedWithSpecs", { count: filledCount }) : t("config.modelsSavedFromFetch", { count: newModels.length }), filledCount > 0 ? 3000 : undefined);
		} finally {
			if (requestRevision === providerRevision.current) {
				savingSelectedModelsRef.current = false;
				setSavingSelectedModels(false);
			}
		}
	};

	/**
	 * 重置为自适应：显式刷当前草稿 baseUrl/apiKey 的 /models 取实报字段，
	 * 再按 pi-ai 目录模板合并后只覆盖模板有值的字段（语义与 ConfigModal.handleResetModelToAdaptive 一致，
	 * 但作用于页内草稿——未保存的 provider 不落盘）。
	 */
	const handleResetModelToAdaptive = async (index: number, reset = true) => {
		const model = modelsRef.current[index];
		if (!model) return;
		setResettingModelKey(String(index));
		const requestRevision = providerRevision.current;
		try {
			let listing: FetchedModel | undefined;
			if (canConnect) {
				const result = await desktopApi.config.fetchModels(baseUrl.trim(), apiKey.trim(), api || undefined, userAgent.trim() ? { "User-Agent": userAgent.trim() } : undefined, connectionProxyMode);
				if (requestRevision !== providerRevision.current) return;
				if (result.success && result.models) {
					listing = result.models.find((item) => item.id === model.id);
				}
			}
			const spec = await lookupModelSpecForProvider(baseUrl.trim(), () => desktopApi.projects.getModelSpec(name.trim() || "draft", model.id, model.name, baseUrl.trim())).catch(() => null);
			if (requestRevision !== providerRevision.current) return;
			if (modelsRef.current[index] !== model) return;
			const effectiveApi = typeof model.api === "string" ? model.api : api;
			const template = mergeAdaptiveModelTemplate(listing, spec, model.id, baseUrl.trim(), effectiveApi);
			const nextModel = reset ? applyAdaptiveTemplateReset(model, template, baseUrl.trim()) : applyAdaptiveTemplateFill(model, template);
			setModels((prev) => prev.map((current, j) => (j === index && current === model ? nextModel : current)));
			showNotice(reset ? template.matchedId ? t("config.modelResetAdaptiveDone", { model: template.matchedId }) : t("config.modelResetAdaptiveKept") : template.thinkingLevelMap ? t("config.providerModelDiscoverDone") : t("config.providerModelDiscoverUnknown"), 3000);
		} catch (error) {
			if (requestRevision === providerRevision.current) showNotice(String(error), 5000, "error");
		} finally {
			if (requestRevision === providerRevision.current) setResettingModelKey(null);
		}
	};

	/** 模型 ID/名称失焦时按 pi-ai 目录补齐空字段（语义与 ModelsTab.applyModelSpecAutoFill 一致，草稿级）。 */
	const applyModelSpecAutoFill = async (index: number, modelId: string) => {
		const trimmed = modelId.trim();
		if (!trimmed) return;
		const model = modelsRef.current[index];
		if (!model || model.id !== trimmed) return;
		const requestRevision = providerRevision.current;
		const spec = await lookupModelSpecForProvider(baseUrl.trim(), () => desktopApi.projects.getModelSpec(name.trim() || "draft", trimmed, model.name, baseUrl.trim()));
		if (requestRevision !== providerRevision.current) return;
		if (modelsRef.current[index] !== model || model.id !== trimmed) return;
		const updates = computeModelSpecPatches(model, spec, baseUrl.trim(), typeof model.api === "string" ? model.api : api);
		if (updates.length === 0) return;
		setModels((prev) => prev.map((current, j) => (j === index && current === model ? applyModelPatches(current, updates) : current)));
		showNotice(t("config.modelSpecAutoFilled", { model: spec?.matchedId ?? trimmed }), 3000);
	};

	/** 手加一行空模型（能力字段留空，由失焦补全/重置为自适应补齐，不写猜测值）。 */
	const handleAddModel = () => {
		setPendingModelFocusKey(String(models.length));
		setModels((prev) => [...prev, { id: "", name: "" }]);
	};

	/** 切换模型批量删除模式；退出或删除后必须清空勾选（行索引随删除漂移）。 */
	const toggleModelBatch = () => {
		if (modelBatchMode) {
			setModelBatchMode(false);
			setSelectedModelIndexes(new Set());
		} else {
			setModelBatchMode(true);
		}
	};
	const clearModelBatch = () => {
		setModelBatchMode(false);
		setSelectedModelIndexes(new Set());
	};

	/**
	 * 测试连接（统一隔离探针）：不落盘正式配置，把当前草稿构建成临时 agent 目录
	 * （models.json + auth.json + PI_CODING_AGENT_DIR）后走真实 pi 探针路径
	 * （见主进程 config:test-provider；与展开卡片同一通道、同一语义）。
	 * 名字未填时用 "draft" 占位：探针只读临时目录，不影响正式配置。
	 */
	const handleTestProvider = async () => {
		if (!canConnect) {
			setTestResult({ success: false, error: t("config.missingBaseUrlApiKey") });
			return;
		}
		const modelId = testModelId.trim() || models[0]?.id || "";
		if (!modelId) {
			setTestResult({ success: false, error: t("config.missingTestModel") });
			return;
		}
		setTesting(true);
		setTestResult(null);
		const requestRevision = providerRevision.current;
		try {
			const providerName = trimmedName || "draft";
			// 草稿可能尚无模型行：探针按 --model 直测，塞一个最小条目保证 pi 能解析 provider
			const probeProvider = buildProviderConfigFromDraft({
				name: providerName,
				baseUrl,
				api,
				apiKey,
				userAgent,
				compat,
				models: models.length > 0 ? models : [{ id: modelId, name: modelId }],
			});
			const result = await desktopApi.config.testProvider(providerName, modelId, probeProvider, apiKey.trim(), connectionProxyMode);
			if (requestRevision !== providerRevision.current) return;
			setTestResult(result);
		} catch (error) {
			if (requestRevision !== providerRevision.current) return;
			setTestResult({ success: false, error: error instanceof Error ? error.message : String(error) });
		} finally {
			if (requestRevision === providerRevision.current) setTesting(false);
		}
	};

	const handleTestModelCapability = async (model: ModelItem, kind: PiModelProbeKind) => {
		const testKey = `${model.id}::${kind}`;
		if (!canConnect || !model.id.trim() || capabilityTests[testKey]?.pending) return;
		setCapabilityTests((previous) => ({ ...previous, [testKey]: { pending: true } }));
		const requestRevision = providerRevision.current;
		const modelRevision = modelDraftRevision.current;
		try {
			const probeModel: ModelItem = kind === "image" ? { ...model, input: [...new Set([...(model.input ?? ["text"]), "text", "image"])] } : kind === "reasoning" ? { ...model, reasoning: true } : { ...model };
			const probeProvider = buildProviderConfigFromDraft({
				name: trimmedName || "draft",
				baseUrl,
				api,
				apiKey,
				userAgent,
				compat: kind === "reasoning" ? { ...compat, supportsReasoningEffort: true } : compat,
				models: [probeModel],
			});
			const result = await desktopApi.config.testProvider(trimmedName || "draft", model.id, probeProvider, apiKey.trim(), connectionProxyMode, kind);
			if (requestRevision !== providerRevision.current || modelRevision !== modelDraftRevision.current) return;
			setCapabilityTests((previous) => ({ ...previous, [testKey]: { pending: false, result } }));
		} catch (error) {
			if (requestRevision !== providerRevision.current || modelRevision !== modelDraftRevision.current) return;
			setCapabilityTests((previous) => ({ ...previous, [testKey]: { pending: false, result: { success: false, testKind: kind, error: error instanceof Error ? error.message : String(error) } } }));
		}
	};

	const capabilityTestProps = (model: ModelItem) => ({
		onTestCapability: handleTestModelCapability,
		testDisabled: !canConnect,
		tests: Object.fromEntries((["text", "image", "reasoning", "tool", "json"] as const).map((kind) => [kind, capabilityTests[`${model.id}::${kind}`]])) as Partial<Record<PiModelProbeKind, { pending: boolean; result?: PiModelProbeResult }>>,
	});

	/** 统一组装当前页草稿，供页内按钮与宿主标题栏保存共用，避免两条保存路径状态不一致。 */
	const submit = useCallback(async (): Promise<boolean> => {
		if (!canConfirm) return false;
		const saved = await props.onConfirm({
			name: trimmedName,
			baseUrl: baseUrl.trim(),
			api,
			apiKey: apiKey.trim(),
			apiKeyUrl: apiKeyUrl.trim(),
			userAgent: userAgent.trim(),
			compat,
			models,
		});
		if (saved) props.onSaveProviderIcon?.(trimmedName, selectedIcon, props.mode === "edit" ? props.initial?.name : undefined);
		return saved;
	}, [api, apiKey, apiKeyUrl, baseUrl, canConfirm, compat, models, props.initial?.name, props.mode, props.onConfirm, props.onSaveProviderIcon, selectedIcon, trimmedName, userAgent]);

	// 保存按钮在 SettingsModal 标题栏，表单页自身不可直接接收点击；
	// 通过父级注入的入口复用同一份草稿，确保标题栏保存不会绕过页内 state。
	useEffect(() => {
		props.onRequestSave?.(submit);
		return () => props.onRequestSave?.(undefined);
	}, [props.onRequestSave, submit]);

	return (
		<div className="flex h-full min-h-0 flex-col">
			{/* 页面头部：返回按钮 + 标题（对齐设置界面头部形态） */}
			<div className="flex shrink-0 items-center gap-2 border-b border-border-subtle px-4 py-2.5">
				<Button type="button" variant="ghost" size="icon-sm" className="size-7 shrink-0 text-muted-foreground hover:text-foreground" onClick={props.onBack} title={t("common.back")} aria-label={t("common.back")}>
					<ArrowLeft size={16} />
				</Button>
				<span className="text-control font-semibold text-foreground">{props.mode === "edit" ? t("config.editProviderDialogTitle") : t("config.addProviderDialogTitle")}</span>
			</div>

			{/* 内容区：配置字段 + 获取模型 + 模型列表（可滚动） */}
			<fieldset disabled={props.disabled} className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
				{props.mode === "add" && <ProviderPresetPicker disabled={fetching || testing} initialSelectedId={props.localPreset?.id} onSelect={selectProviderPreset} />}
				<div className="config-provider-form grid gap-5 rounded-xl border border-border-subtle p-5 sm:p-6">
					<div className="flex justify-center py-1">
						<Popover>
							<PopoverTrigger asChild>
								<Button variant="outline" className="relative size-20 rounded-2xl p-3" aria-label={t("config.providerIcon")} title={t("config.providerIcon")}>
									<ProviderPresetIcon icon={selectedIcon} size={48} />
									<Pencil size={12} className="absolute bottom-1.5 right-1.5 text-muted-foreground" aria-hidden="true" />
								</Button>
							</PopoverTrigger>
							<PopoverContent align="center" className="w-80 p-3" aria-label={t("config.providerIcon")}>
								<div className="grid max-h-72 grid-cols-5 gap-2 overflow-y-auto">
									{PROVIDER_ICON_CHOICES.map((icon) => (
										<button
											key={icon}
											type="button"
											title={icon}
											aria-label={`${t("config.providerIcon")}: ${icon}`}
											aria-pressed={selectedIcon === icon}
											className={`flex min-w-0 flex-col items-center gap-1 rounded-lg border p-1.5 hover:bg-muted ${selectedIcon === icon ? "border-primary bg-primary/10" : "border-transparent"}`}
											onClick={() => setSelectedIcon(icon)}
										>
											<ProviderPresetIcon icon={icon} size={32} />
											<span className="w-full truncate text-center text-[10px] text-text-secondary">{icon}</span>
										</button>
									))}
								</div>
							</PopoverContent>
						</Popover>
					</div>
					<div className="grid gap-2">
						<Label className="text-sm font-medium text-text-primary">{t("config.addProviderName")}</Label>
						<div className="flex min-w-0 flex-col gap-1">
							<Input
								value={name}
								className="h-10 min-w-0 rounded-lg border border-border-subtle bg-bg-panel px-3 text-sm text-text-primary"
								placeholder={t("config.providerNamePlaceholder")}
								onChange={(e) => {
									// 探针和目录补全使用供应商名称，/models 请求和已编辑的勾选项与名称无关。
									invalidateProviderRequests();
									setName(e.target.value);
								}}
								onKeyDown={(e) => {
									if (e.key === "Enter") submit();
								}}
							/>
							{trimmedName !== "" && !nameValid && <span className="text-[11px] leading-relaxed text-destructive">{t("config.providerNameRule")}</span>}
							{duplicate && <span className="text-[11px] leading-relaxed text-destructive">{t("config.providerNameDuplicate")}</span>}
						</div>
					</div>
					{/* 连接字段 + 测试连接 + 兼容性：与模型页展开卡片同一套组件（ProviderConnectionForm） */}
					{baseUrl === MAGPIE_URL && <p className="text-xs leading-relaxed text-muted-foreground">{t("config.magpieLocal")}</p>}
					<ProviderConnectionForm
						baseUrl={baseUrl}
						api={api}
						apiKey={apiKey}
						apiKeyUrl={apiKeyUrl}
						userAgent={userAgent}
						onChangeBaseUrl={(value) => {
							if (props.mode === "add" && value !== baseUrl) {
								if (value === MAGPIE_URL) setApiKey(MAGPIE_CLIENT);
								else if (apiKey === MAGPIE_CLIENT || baseUrl === MAGPIE_URL) setApiKey("");
							}
							changeConnectionField(setBaseUrl, value);
						}}
						onChangeApi={(value) => changeConnectionField(setApi, value)}
						onChangeApiKey={(value) => changeConnectionField(setApiKey, value)}
						onChangeApiKeyUrl={setApiKeyUrl}
						onChangeUserAgent={(value) => changeConnectionField(setUserAgent, value)}
						compat={compat}
						onChangeCompat={(next) => {
							compatTouched.current = true;
							setCompat(next);
						}}
						testModelId={testModelId}
						onChangeTestModelId={setTestModelId}
						testing={testing}
						firstModelId={models[0]?.id}
						onTest={() => void handleTestProvider()}
						onClearTestResult={() => setTestResult(null)}
						testProxyMode={testProxyMode}
						onChangeTestProxyMode={setTestProxyMode}
						testResult={testResult}
						testHint={t((fetchedModels?.length ?? 0) > 0 ? "config.testFailedButModelsFetched" : "config.testConnectionHint")}
						compact
					/>
				</div>

				{/* ── 模型配置区：获取 /models + 勾选保存 + 已配置列表（新增/编辑共用） ── */}
				<div className="mt-4 border-t border-border-subtle pt-3">
					<div className="mb-2 flex items-center justify-between gap-2">
						<div className="flex min-w-0 flex-wrap items-center gap-2">
							<span className="text-xs font-semibold text-text-primary">{t("config.modelList")}</span>
							{modelBatchMode && (
								<span className="rounded-full bg-[color:var(--color-accent-soft)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[color:var(--color-accent)]">
									{t("config.modelBatchSelected", {
										selected: countSelectedModelIndexes(selectedModelIndexes, models.length),
										total: models.length,
									})}
								</span>
							)}
						</div>
						{/* 与展开卡片同款工具组：手动添加 + 获取模型 + 批量删除/取消 + 删除选中 */}
						<div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
							<Button type="button" variant="outline" size="sm" className="h-7" onClick={handleAddModel}>
								{t("config.addModelManual")}
							</Button>
							<Button type="button" variant="outline" size="sm" className="h-7" onClick={() => void handleFetchModels()} disabled={fetching || savingSelectedModels || !canConnect}>
								<RefreshCw size={13} className={fetching ? "animate-pideck-spin" : ""} aria-hidden="true" />
								{fetching ? t("config.fetchingModels") : t("config.fetchModels")}
							</Button>
							<Button type="button" variant={modelBatchMode ? "secondary" : "outline"} size="sm" className={`h-7${modelBatchMode ? "" : " text-destructive hover:bg-destructive/10 hover:text-destructive"}`} onClick={toggleModelBatch} disabled={models.length === 0}>
								{modelBatchMode ? <X className="size-3.5" aria-hidden="true" /> : <Trash2 className="size-3.5" aria-hidden="true" />}
								{modelBatchMode ? t("common.cancel") : t("common.deleteBatch")}
							</Button>
							{modelBatchMode && (
								<Button
									type="button"
									variant="destructive"
									size="sm"
									className="h-7"
									onClick={() => {
										if (countSelectedModelIndexes(selectedModelIndexes, models.length) === 0) return;
										setModels((prev) => removeSelectedModelIndexes(prev, selectedModelIndexes));
										clearModelBatch();
									}}
									disabled={countSelectedModelIndexes(selectedModelIndexes, models.length) === 0}
								>
									<Trash2 className="size-3.5" aria-hidden="true" />
									{t("common.deleteSelected")} ({countSelectedModelIndexes(selectedModelIndexes, models.length)})
								</Button>
							)}
						</div>
					</div>
					{/* 获取结果勾选（拉取成功才显示） */}
					{fetchedModels && fetchedModels.length > 0 && (
						<div className="mb-2 flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-subtle p-2.5">
							<FetchedModelCombobox models={fetchedModels} value={selectedFetchedIds} existingModelIds={models.map((model) => model.id)} onChange={selectFetchedModels} />
							<div className="flex justify-end border-t border-border-subtle pt-2">
								<Button type="button" variant="default" size="sm" disabled={selectedFetchedIds.length === 0 || savingSelectedModels} onClick={saveSelectedFetched}>
									{savingSelectedModels ? t("common.saving") : t("config.saveSelectedModels")}
								</Button>
							</div>
						</div>
					)}
					{(selectedFetchedIds.length > 0 || models.length > 0) && (
						<div className="mb-2 grid gap-2 rounded-md border border-border-subtle p-2.5">
							<div className="flex flex-wrap items-center justify-between gap-2">
								<Label className="text-xs text-text-secondary">{t("config.providerModelDetails")}</Label>
								<div className="flex min-w-0 items-center gap-2">
									<ConfigSelect
										value={detailSelection}
										placeholder={t("config.providerModelDetailsOpen")}
										options={[
											...models.map((model) => ({ value: `configured:${model.id}`, label: `${t("config.providerModelSourceSaved")} · ${model.name || model.id}` })),
											...(fetchedModels ?? []).filter((model) => selectedFetchedIds.includes(model.id)).map((model) => ({ value: `fetched:${model.id}`, label: `${fetchedModelSources[model.id] ?? t("config.providerModelSourceListing")} · ${model.name || model.id}` })),
										]}
										onChange={changeDetailSelection}
									/>
									{detailSelection && (
										<Button type="button" variant="ghost" size="sm" onClick={() => changeDetailSelection("")}>
											{t("config.providerModelDetailsClose")}
										</Button>
									)}
								</div>
							</div>
							{detailSelection.startsWith("fetched:") &&
								(() => {
									const id = detailSelection.slice(8);
									const fetched = fetchedModels?.find((model) => model.id === id);
									if (!fetched) return null;
									const base = buildModelsFromFetchedSelection([fetched], [id], [])[0] ?? { id, name: fetched.name ?? id };
									const current = fetchedModelDrafts[id] ?? base;
									return (
										<fieldset disabled={savingSelectedModels} className="min-w-0">
											<ProviderModelDetails model={current} inheritedApi={api} source={fetchedModelSources[id] ?? t("config.providerModelSourceListing")} onChange={(model) => saveFetchedModelDraft(id, model)} {...capabilityTestProps(current)} />
										</fieldset>
									);
								})()}
							{detailSelection.startsWith("configured:") &&
								(() => {
									const id = detailSelection.slice(11);
									const index = models.findIndex((item) => item.id === id);
									const model = models[index];
									if (!model) return null;
									return <ProviderModelDetails model={model} inheritedApi={api} source={t("config.providerModelSourceSaved")} onChange={(updated) => saveConfiguredModelDraft(id, updated)} {...capabilityTestProps(model)} />;
								})()}
						</div>
					)}
					{fetchError && <div className="mb-2 rounded-sm border border-danger/20 bg-danger-soft px-3 py-2 text-[11px] leading-relaxed text-danger whitespace-pre-line">{fetchError}</div>}
					{/* 已配置模型列表：与展开卡片同款模型表格（页内草稿管理，确认时随 provider 一起提交） */}
					<CompactModelList
						models={models}
						api={api}
						onChange={(index, model) => {
							modelDraftRevision.current++;
							setModels((previous) => previous.map((item, i) => (i === index ? model : item)));
						}}
						onDelete={(index) => setModels((previous) => previous.filter((_, i) => i !== index))}
						onReorder={setModels}
						onTest={(index) => void handleTestModelCapability(models[index], "text")}
						onDiscoverModel={(index) => void handleResetModelToAdaptive(index, false)}
						onModelIdentityBlur={(index) => void applyModelSpecAutoFill(index, models[index]?.id ?? "").catch((error) => showNotice(String(error), 5000, "error"))}
						resettingModelIndex={resettingModelKey === null ? undefined : Number(resettingModelKey)}
						detailsProps={capabilityTestProps}
					/>
					<p className="mt-1.5 text-[11px] leading-relaxed text-text-tertiary">{t("config.providerDialogModelsHint")}</p>
				</div>
			</fieldset>
		</div>
	);
}
