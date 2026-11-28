import { useMemo, useState } from "react";
import { AlertCircle, CheckCircle2, LoaderCircle } from "lucide-react";
import { Button } from "../components/ui-shadcn/button";
import { Input } from "../components/ui-shadcn/input";
import { Label } from "../components/ui-shadcn/label";
import { Checkbox } from "../components/ui-shadcn/checkbox";
import { ConfigSelect } from "./ConfigShared";
import { API_TYPE_LABELS, PROVIDER_API_OPTIONS } from "./providerHeaders";
import { t } from "../i18n";
import type { ModelItem } from "./configTypes";
import type { PiModelProbeKind, PiModelProbeResult } from "../../../shared/types/fetchedModel";
import { resolveThinkingPickerLevels } from "../components/session/sessionPickerOptions";
import { ModelProbeStatus } from "./ModelProbeStatus";

export const PI_REASONING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const INHERIT_API = "__provider_default__";

export function configuredThinkingLevels(model: ModelItem): string[] | undefined {
	if (model.reasoning === undefined && !Object.entries(model.thinkingLevelMap ?? {}).some(([level, wire]) => level !== "off" && typeof wire === "string")) return undefined;
	return resolveThinkingPickerLevels({ backend: "pi", configuredPiModel: { reasoning: model.reasoning ?? true, thinkingLevelMap: model.thinkingLevelMap } }).map((option) => option.value);
}

/** First quick selection creates an exact set; further edits retain custom wire values. */
export function toggleThinkingLevel(model: ModelItem, level: (typeof PI_REASONING_LEVELS)[number]): ModelItem {
	const current = configuredThinkingLevels(model) ?? [];
	const selected = current.includes(level) ? current.filter((item) => item !== level) : [...current, level];
	const thinkingLevelMap = Object.fromEntries(PI_REASONING_LEVELS.map((key) => [key, selected.includes(key) ? typeof model.thinkingLevelMap?.[key] === "string" ? model.thinkingLevelMap[key] : key : null]));
	return { ...model, reasoning: selected.some((key) => key !== "off"), thinkingLevelMap };
}

export function updateThinkingLevelMapping(model: ModelItem, level: (typeof PI_REASONING_LEVELS)[number], mode: "inherit" | "disabled" | "custom", wireValue = ""): ModelItem {
	const nextMap = { ...(model.thinkingLevelMap ?? {}) };
	if (mode === "inherit" || (mode === "custom" && wireValue.trim() === "")) delete nextMap[level];
	else if (mode === "disabled") nextMap[level] = null;
	else nextMap[level] = wireValue;
	return { ...model, ...(Object.keys(nextMap).length ? { thinkingLevelMap: nextMap } : { thinkingLevelMap: undefined }) };
}

export function updateModelReasoning(model: ModelItem, value: string): ModelItem {
	if (value === "default") {
		const next = { ...model };
		delete next.reasoning;
		return next;
	}
	return { ...model, reasoning: value === "yes" };
}

export function updateModelApiOverride(model: ModelItem, value: string): ModelItem {
	const next = { ...model };
	if (value === INHERIT_API) delete next.api;
	else next.api = value;
	return next;
}

export function updateModelInput(model: ModelItem, kind: "text" | "image", enabled: boolean): ModelItem {
	const next = new Set(Array.isArray(model.input) ? model.input : []);
	if (enabled) next.add(kind);
	else next.delete(kind);
	if (next.size === 0) {
		const updated = { ...model };
		delete updated.input;
		return updated;
	}
	return { ...model, input: [...next] };
}

export function updateModelCapacity(model: ModelItem, field: "contextWindow" | "maxTokens", value: string): ModelItem {
	const next = { ...model };
	if (value.trim() === "") delete next[field];
	else {
		const parsed = Number(value);
		if (Number.isSafeInteger(parsed) && parsed >= 1) next[field] = parsed;
	}
	return next;
}

function effectiveApi(modelApi: unknown, providerApi: string): string {
	return typeof modelApi === "string" && modelApi.trim() ? modelApi : providerApi;
}

function isGoogleApi(api: string): boolean {
	return api === "google-generative-ai" || api === "google-vertex";
}

function mappingHint(api: string): string {
	if (isGoogleApi(api)) return t("config.providerModelGoogleMappingHint");
	if (api === "openai-completions" || api === "openai-chat-completions") return t("config.providerModelChatMappingHint");
	return t("config.providerModelMappingHint");
}

function capabilityTestLabel(kind: PiModelProbeKind): string {
	if (kind === "image") return t("config.providerModelTest.image");
	if (kind === "reasoning") return t("config.providerModelTest.reasoning");
	if (kind === "json") return t("config.providerModelTest.json");
	if (kind === "tool") return t("config.providerModelTest.tool");
	return t("config.providerModelTest.text");
}

/** Controlled detail editor. Missing fields stay missing; only explicit user edits create overrides. */
export function ProviderModelDetails(props: {
	model: ModelItem;
	inheritedApi: string;
	source: string;
	onChange: (model: ModelItem) => void;
	onTestCapability?: (model: ModelItem, kind: PiModelProbeKind) => void;
	testDisabled?: boolean;
	tests?: Partial<Record<PiModelProbeKind, { pending: boolean; result?: PiModelProbeResult }>>;
}) {
	const apiOptions = useMemo(
		() => [
			{ value: INHERIT_API, label: t("config.providerModelInherit") },
			...PROVIDER_API_OPTIONS.map((value) => ({ value, label: API_TYPE_LABELS[value] ?? value })),
			...(typeof props.model.api === "string" && !PROVIDER_API_OPTIONS.includes(props.model.api) ? [{ value: props.model.api, label: props.model.api }] : []),
		],
		[props.model.api],
	);
	const modelApi = effectiveApi(props.model.api, props.inheritedApi);
	const reasoningValue = props.model.reasoning === true ? "yes" : props.model.reasoning === false ? "no" : "default";
	const inputs = Array.isArray(props.model.input) ? props.model.input : undefined;
	const apiValue = typeof props.model.api === "string" && props.model.api ? props.model.api : INHERIT_API;
	const isGoogle = isGoogleApi(modelApi);
	const supportedLevels = configuredThinkingLevels(props.model);
	const [customLevel, setCustomLevel] = useState<{ modelId: string; level: (typeof PI_REASONING_LEVELS)[number] } | null>(null);

	return (
		<section className="@container mt-3 rounded-lg border border-border-subtle bg-bg-panel p-3" aria-label={t("config.providerModelDetails")}>
			<div className="mb-3 flex flex-wrap items-center justify-between gap-2">
				<div className="min-w-0">
					<h4 className="truncate text-sm font-semibold text-text-primary">{props.model.name || props.model.id}</h4>
					<p className="truncate text-[11px] text-text-tertiary">
						{props.model.id} · {props.source}
					</p>
				</div>
				<span className="text-[11px] text-text-tertiary">{t("config.providerModelDetails")}</span>
			</div>

			<div className="grid gap-3 sm:grid-cols-2">
				<div className="space-y-1.5">
					<Label className="text-xs text-text-secondary">{t("config.providerModelProtocol")}</Label>
					<ConfigSelect value={apiValue} options={apiOptions} onChange={(value) => props.onChange(updateModelApiOverride(props.model, value))} />
					{apiValue === INHERIT_API && <p className="text-[11px] text-text-tertiary">{props.inheritedApi || t("config.providerModelUnknown")}</p>}
				</div>
				<div className="space-y-1.5">
					<Label className="text-xs text-text-secondary">{t("config.providerModelReasoning")}</Label>
					<ConfigSelect
						value={reasoningValue}
						options={[
							{ value: "default", label: t("config.providerModelOverrideDefault") },
							{ value: "yes", label: t("config.providerModelOverrideYes") },
							{ value: "no", label: t("config.providerModelOverrideNo") },
						]}
						onChange={(value) => props.onChange(updateModelReasoning(props.model, value))}
					/>
				</div>
				<div className="space-y-1.5">
					<Label className="text-xs text-text-secondary">{t("config.providerModelContext")}</Label>
					<Input aria-label={t("config.providerModelContext")} type="number" min={1} step={1} value={props.model.contextWindow ?? ""} placeholder={t("config.providerModelUnknown")} onChange={(event) => props.onChange(updateModelCapacity(props.model, "contextWindow", event.target.value))} />
					<div className="flex flex-wrap gap-1">
						{[32000, 64000, 128000, 192000, 256000, 1000000].map((value) => (
							<Button key={value} type="button" variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" title={`${value.toLocaleString()} tokens`} onClick={() => props.onChange(updateModelCapacity(props.model, "contextWindow", String(value)))}>
								{value === 1000000 ? "1M" : `${value / 1000}K`}
							</Button>
						))}
					</div>
				</div>
				<div className="space-y-1.5">
					<Label className="text-xs text-text-secondary">{t("config.providerModelMaxTokens")}</Label>
					<Input aria-label={t("config.providerModelMaxTokens")} type="number" min={1} step={1} value={props.model.maxTokens ?? ""} placeholder={t("config.providerModelUnknown")} onChange={(event) => props.onChange(updateModelCapacity(props.model, "maxTokens", event.target.value))} />
					<div className="flex flex-wrap gap-1">
						{[32000, 64000, 128000].map((value) => (
							<Button key={value} type="button" variant="outline" size="sm" className="h-6 px-1.5 text-[11px]" title={`${value.toLocaleString()} tokens`} onClick={() => props.onChange(updateModelCapacity(props.model, "maxTokens", String(value)))}>
								{value / 1000}K
							</Button>
						))}
					</div>
				</div>
			</div>

			<div className="mt-3">
				<div className="mb-1.5 flex items-center justify-between gap-2">
					<Label className="text-xs text-text-secondary">
						{t("config.providerInputText")} / {t("config.providerInputImage")}
					</Label>
					{inputs === undefined && <span className="text-[11px] text-text-tertiary">{t("config.providerModelUnknown")}</span>}
				</div>
				<div className="grid grid-cols-2 gap-2">
					{(["text", "image"] as const).map((kind) => (
						<label key={kind} className="flex cursor-pointer items-center gap-2 rounded-md border border-border-subtle px-2.5 py-2 text-xs text-text-secondary">
							<Checkbox checked={inputs?.includes(kind) ?? false} onCheckedChange={(checked) => props.onChange(updateModelInput(props.model, kind, checked === true))} />
							{kind === "text" ? t("config.providerInputText") : t("config.providerInputImage")}
						</label>
					))}
				</div>
			</div>

			<div className="mt-3">
				<Label className="mb-1.5 block text-xs text-text-secondary">{t("config.providerModelThinkingLevels")}</Label>
				<p className="mb-2 text-[11px] text-text-secondary" data-testid="model-thinking-summary">{supportedLevels === undefined ? t("config.providerModelThinkingUnknown") : `${Object.keys(props.model.thinkingLevelMap ?? {}).length ? t("config.providerModelThinkingConfigured") : t("config.providerModelThinkingPiDefaults")}: ${supportedLevels.map((level) => { const wire = props.model.thinkingLevelMap?.[level as keyof typeof props.model.thinkingLevelMap]; return typeof wire === "string" && wire !== level ? `${level} → ${wire}` : level; }).join(" · ") || t("config.providerModelDisabled")}`}</p>
				<div className="mb-2 flex flex-wrap gap-1.5" aria-label={t("config.providerModelThinkingQuickSelect")}>
					{PI_REASONING_LEVELS.map((level) => <Button key={level} type="button" size="sm" variant={supportedLevels?.includes(level) ? "secondary" : "outline"} aria-pressed={supportedLevels?.includes(level) ?? false} className="h-7 px-2 text-xs" onClick={() => props.onChange(toggleThinkingLevel(props.model, level))}>{level}</Button>)}
				</div>
				<p className="mb-2 text-[11px] text-text-tertiary">{t("config.providerModelThinkingQuickHint")}</p>
				<details>
				<summary className="mb-2 cursor-pointer text-xs text-text-secondary">{t("config.providerModelThinkingAdvanced")}</summary>
				<div className="grid gap-1.5 @2xl:grid-cols-2">
					{PI_REASONING_LEVELS.map((level) => {
						const wire = props.model.thinkingLevelMap?.[level];
						const editingCustom = customLevel?.modelId === props.model.id && customLevel.level === level;
						const mode = editingCustom ? "custom" : wire === null ? "disabled" : typeof wire === "string" ? "custom" : "inherit";
						return (
							<div key={level} className="grid grid-cols-[60px_132px_minmax(0,1fr)] items-center gap-1.5">
								<span className="text-[11px] font-medium text-text-secondary">{level}</span>
								<ConfigSelect
									value={mode}
									options={[
										{ value: "inherit", label: t("config.providerModelThinkingDefault") },
										{ value: "disabled", label: t("config.providerModelDisabled") },
										{ value: "custom", label: t("config.providerModelCustom") },
									]}
									onChange={(value) => {
										if (value === "custom") {
											setCustomLevel({ modelId: props.model.id, level });
											return;
										}
										if (editingCustom) setCustomLevel(null);
										const mappingMode = value === "disabled" ? "disabled" : "inherit";
										props.onChange(updateThinkingLevelMapping(props.model, level, mappingMode));
									}}
								/>
								{mode === "custom" && isGoogle ? (
									<ConfigSelect value={typeof wire === "string" ? wire : ""} options={["minimal", "low", "medium", "high"].map((value) => ({ value, label: value }))} onChange={(value) => props.onChange(updateThinkingLevelMapping(props.model, level, value ? "custom" : "inherit", value))} />
								) : mode === "custom" ? (
									<Input aria-label={`${level} ${t("config.providerModelWirePlaceholder")}`} value={typeof wire === "string" ? wire : ""} placeholder={t("config.providerModelWirePlaceholder")} onChange={(event) => props.onChange(updateThinkingLevelMapping(props.model, level, "custom", event.target.value))} />
								) : (
									<span className="truncate text-[10px] text-text-tertiary">{mode === "inherit" ? supportedLevels === undefined ? t("config.providerModelUnknown") : supportedLevels.includes(level) ? level : t("config.providerModelDisabled") : "null"}</span>
								)}
							</div>
						);
					})}
				</div>
				</details>
			</div>

			{props.onTestCapability && (
				<div className="mt-3 border-t border-border-subtle pt-3" aria-label={t("config.providerModelCapabilityTests")}>
					<div className="mb-2 flex flex-wrap items-center justify-between gap-2">
						<Label className="text-xs font-medium text-text-secondary">{t("config.providerModelCapabilityTests")}</Label>
						<span className="text-[10px] text-amber-700 dark:text-amber-300">{t("config.providerModelTestMayCost")}</span>
					</div>
					<div className="flex flex-wrap gap-1.5">
						{(["text", "image", "reasoning", "tool", "json"] as const).map((kind) => {
							const state = props.tests?.[kind];
							return (
								<Button key={kind} type="button" variant="outline" size="sm" className="h-7" disabled={props.testDisabled || state?.pending || !props.model.id.trim()} onClick={() => props.onTestCapability?.(props.model, kind)}>
									{state?.pending ? <LoaderCircle size={13} className="animate-pideck-spin" aria-hidden="true" /> : state?.result?.success ? <CheckCircle2 size={13} className="text-emerald-600" aria-hidden="true" /> : state?.result ? <AlertCircle size={13} className="text-destructive" aria-hidden="true" /> : null}
									{capabilityTestLabel(kind)}
								</Button>
							);
						})}
					</div>
					{(["text", "image", "reasoning", "tool", "json"] as const).map((kind) => {
						const state = props.tests?.[kind];
						if (!state?.pending && !state?.result) return null;
						return (
							<div key={kind} className="mt-1.5"><span className="text-[11px] text-text-tertiary">{capabilityTestLabel(kind)}</span><ModelProbeStatus {...state} /></div>
						);
					})}
				</div>
			)}
			{props.onTestCapability && <p className="mt-1 text-[10px] leading-relaxed text-text-tertiary">{t("config.providerModelTestLimit")}</p>}
			<p className="mt-2 text-[11px] leading-relaxed text-text-tertiary">{mappingHint(modelApi)}</p>
			<p className="mt-1 text-[11px] leading-relaxed text-text-tertiary">{t("config.providerModelCapacityHint")}</p>
		</section>
	);
}
