import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, LoaderCircle, Pencil, PlugZap, Trash2 } from "lucide-react";
import { Button } from "../components/ui-shadcn/button";
import { Input } from "../components/ui-shadcn/input";
import { Switch } from "../components/ui-shadcn/switch";
import { Dialog, DialogContent, DialogTitle } from "../components/ui-shadcn/dialog";
import { ProviderModelDetails } from "./ProviderModelDetails";
import { ModelProbeStatus } from "./ModelProbeStatus";
import type { ModelItem } from "./configTypes";
import { t } from "../i18n";

/** One row per model; capabilities live in the existing detail editor. */
export function CompactModelList(props: {
	models: ModelItem[];
	api: string;
	onChange: (index: number, model: ModelItem) => void;
	onDelete: (index: number) => void;
	onReorder?: (models: ModelItem[]) => void;
	onTest: (index: number) => void;
	onResetModel?: (index: number) => void;
	onDiscoverModel?: (index: number) => void;
	onModelIdentityBlur?: (index: number) => void;
	resettingModelIndex?: number;
	extraDetails?: (index: number) => ReactNode;
	isEnabled?: (index: number) => boolean;
	onToggleEnabled?: (index: number) => void;
	detailsProps?: (model: ModelItem) => Partial<Parameters<typeof ProviderModelDetails>[0]>;
}) {
	const [editing, setEditing] = useState<number | null>(null);
	const previousLength = useRef(props.models.length);
	useEffect(() => {
		if (props.models.length > previousLength.current && props.models.at(-1)?.id === "") setEditing(props.models.length - 1);
		previousLength.current = props.models.length;
	}, [props.models]);
	const model = editing === null ? undefined : props.models[editing];
	const move = (index: number, direction: number) => {
		const target = index + direction;
		if (!props.onReorder || target < 0 || target >= props.models.length) return;
		const models = [...props.models];
		[models[index], models[target]] = [models[target], models[index]];
		props.onReorder(models);
		setEditing(target);
	};
	return (
		<>
			<div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle" data-testid="compact-model-list">
				{props.models.length === 0 && <p className="p-6 text-center text-control text-muted-foreground">{t("config.emptyModels")}</p>}
				{props.models.map((item, index) => {
					const state = props.detailsProps?.(item)?.tests?.text;
					return (
					<div key={`${index}:${item.id}`} className="px-3 py-2">
					<div className="flex min-h-8 items-center gap-2">
						<button type="button" className="min-w-0 flex-1 text-left" onClick={() => { setEditing(index); props.onModelIdentityBlur?.(index); }}>
							<span className="block truncate text-control font-medium">{item.name || item.id || t("config.modelId")}</span>
							{item.name && item.name !== item.id && <span className="block truncate text-micro text-muted-foreground">{item.id}</span>}
						</button>
						{item.contextWindow && <span className="rounded border border-border px-1 text-micro text-muted-foreground">{item.contextWindow >= 1000000 ? `${item.contextWindow / 1000000}M` : `${Math.round(item.contextWindow / 1000)}K`}</span>}
						{item.input?.includes("image") && <span className="rounded border border-border px-1 text-micro text-muted-foreground">{t("config.providerInputImage")}</span>}
						<Button variant="ghost" size="icon-sm" title={t("config.providerModelSpeedTest")} aria-label={t("config.providerModelSpeedTest")} disabled={props.detailsProps?.(item)?.testDisabled || state?.pending || !item.id.trim()} onClick={() => props.onTest(index)}>
							{state?.pending ? <LoaderCircle size={14} className="animate-pideck-spin" aria-hidden="true" /> : <PlugZap size={14} />}
						</Button>
						<Button variant="ghost" size="icon-sm" title={t("common.edit")} aria-label={t("common.edit")} onClick={() => { setEditing(index); props.onModelIdentityBlur?.(index); }}>
							<Pencil size={14} />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							title={t("common.delete")}
							aria-label={t("common.delete")}
							onClick={() => {
								setEditing(null);
								props.onDelete(index);
							}}
						>
							<Trash2 size={14} />
						</Button>
						{props.onToggleEnabled && <Switch aria-label={t("common.enabled")} checked={props.isEnabled?.(index) ?? true} onCheckedChange={() => props.onToggleEnabled?.(index)} />}
					</div>
					<ModelProbeStatus {...state} />
					</div>
				); })}
			</div>
			<Dialog
				open={Boolean(model)}
				onOpenChange={(open) => {
					if (!open) setEditing(null);
				}}
			>
				<DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-2xl">
					<DialogTitle>{t("config.providerModelDetails")}</DialogTitle>
					{model && editing !== null && (
						<>
							<label className="grid gap-1 text-control">
								{t("config.modelId")}
								<Input autoFocus aria-label={t("config.modelId")} value={model.id} onBlur={() => props.onModelIdentityBlur?.(editing)} onChange={(event) => props.onChange(editing, { ...model, id: event.target.value })} />
							</label>
							<label className="grid gap-1 text-control">
								{t("config.name")}
								<Input aria-label={t("config.name")} value={model.name ?? model.id} onBlur={() => props.onModelIdentityBlur?.(editing)} onChange={(event) => props.onChange(editing, { ...model, name: event.target.value })} />
							</label>
							<ProviderModelDetails {...props.detailsProps?.(model)} model={model} inheritedApi={props.api} source={t("config.providerModelSourceSaved")} onChange={(next) => props.onChange(editing, next)} />
							{props.onDiscoverModel && <Button variant="outline" size="sm" disabled={props.resettingModelIndex === editing} onClick={() => props.onDiscoverModel?.(editing)}>{props.resettingModelIndex === editing && <LoaderCircle size={13} className="animate-pideck-spin" />}{t("config.providerModelDiscover")}</Button>}
							{props.extraDetails?.(editing)}
							<details className="text-control text-muted-foreground">
								<summary className="cursor-pointer">{t("config.modelCost")}</summary>
								<div className="mt-2 grid grid-cols-2 gap-2">
									{(["input", "output", "cacheRead", "cacheWrite"] as const).map((field) => (
										<label key={field} className="grid gap-1">
											{t(field === "input" ? "config.costInput" : field === "output" ? "config.costOutput" : field === "cacheRead" ? "config.costCacheRead" : "config.costCacheWrite")}
											<Input
												type="number"
												min={0}
												step="any"
												value={model.cost?.[field] ?? ""}
												onChange={(event) => {
													const value = Number(event.target.value);
													if (!event.target.value.trim() || !Number.isFinite(value) || value < 0) return;
													props.onChange(editing, { ...model, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ...model.cost, [field]: value } });
												}}
											/>
										</label>
									))}
								</div>
							</details>
							{props.onReorder && (
								<div className="flex gap-1">
									<Button variant="ghost" size="icon-sm" aria-label={t("config.moveModelUp")} disabled={editing === 0} onClick={() => move(editing, -1)}>
										<ArrowUp size={14} />
									</Button>
									<Button variant="ghost" size="icon-sm" aria-label={t("config.moveModelDown")} disabled={editing === props.models.length - 1} onClick={() => move(editing, 1)}>
										<ArrowDown size={14} />
									</Button>
								</div>
							)}
							{props.onResetModel && (
								<Button variant="outline" size="sm" disabled={props.resettingModelIndex === editing} onClick={() => props.onResetModel!(editing)}>
									{t("config.modelResetAdaptive")}
								</Button>
							)}
						</>
					)}
				</DialogContent>
			</Dialog>
		</>
	);
}
