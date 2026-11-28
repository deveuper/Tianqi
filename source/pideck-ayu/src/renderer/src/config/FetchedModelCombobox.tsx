import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { t } from "../i18n";
import { Button } from "../components/ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../components/ui-shadcn/popover";
import { Command, CommandInput, CommandItem, CommandList } from "../components/ui-shadcn/command";
import type { FetchedModel } from "../../../shared/types/fetchedModel";

/** Searchable multi-selection; existing models cannot be added twice. */
export function FetchedModelCombobox(props: { models: FetchedModel[]; value: string[]; existingModelIds: string[]; onChange: (value: string[]) => void }) {
	const [open, setOpen] = useState(false);
	const [filter, setFilter] = useState("");
	const existing = new Set(props.existingModelIds);
	const selected = new Set(props.value);
	const query = filter.trim().toLowerCase();
	const visible = props.models.filter((model) => `${model.id} ${model.name ?? ""}`.toLowerCase().includes(query));
	const selectable = visible.filter((model) => !existing.has(model.id));
	const allSelected = selectable.length > 0 && selectable.every((model) => selected.has(model.id));
	const summary = t("config.modelFetchSelectionSummary", { selected: props.value.length, total: props.models.length });
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button type="button" variant="outline" role="combobox" aria-expanded={open} aria-label={t("config.modelSearchPlaceholder")} className="w-full justify-between text-control">
					<span className="truncate">{summary}</span>
					<ChevronDown size={14} className="shrink-0" />
				</Button>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-72 max-w-[90vw] p-0">
				<Command shouldFilter={false}>
					<CommandInput value={filter} onValueChange={setFilter} placeholder={t("config.modelSearchPlaceholder")} aria-label={t("config.modelSearchPlaceholder")} />
					<CommandList className="max-h-72">
						{visible.map((model) => (
							<CommandItem
								key={model.id}
								value={model.id}
								disabled={existing.has(model.id)}
								onSelect={() => {
									const next = new Set(props.value);
									if (next.has(model.id)) next.delete(model.id);
									else next.add(model.id);
									props.onChange([...next]);
								}}
							>
								<Check size={14} className={selected.has(model.id) || existing.has(model.id) ? "opacity-100" : "opacity-0"} />
								<span className="min-w-0 flex-1">
									<span className="block truncate">{model.name || model.id}</span>
									{model.name && model.name !== model.id && <span className="block truncate text-[11px] text-text-tertiary">{model.id}</span>}
								</span>
								{existing.has(model.id) && <span className="text-[11px] text-text-tertiary">{t("config.configured")}</span>}
							</CommandItem>
						))}
						{visible.length === 0 && <div className="p-3 text-center text-xs text-text-tertiary">{t("app.modelPickerEmpty")}</div>}
					</CommandList>
				</Command>
				<div className="flex items-center justify-between gap-2 border-t border-border-subtle px-2 py-1.5">
					<span className="text-[11px] text-text-tertiary">{summary}</span>
					<Button
						type="button"
						variant="ghost"
						size="sm"
						disabled={selectable.length === 0}
						onClick={() => {
							const ids = new Set(selectable.map((model) => model.id));
							props.onChange(allSelected ? props.value.filter((id) => !ids.has(id)) : [...new Set([...props.value, ...ids])]);
						}}
					>
						{allSelected ? t("common.deselectAll") : t("common.selectAll")}
					</Button>
				</div>
			</PopoverContent>
		</Popover>
	);
}
