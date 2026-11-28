import { useId, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { ArrowUpRight, Search } from "lucide-react";
import { openSettingsAtom, managedPiAgentEditionAtom } from "../../../atoms";
import { t } from "../../../i18n";
import { searchSettings, settingsSearchEntries } from "../../../utils/settingsSearch";
import { Input } from "../../ui-shadcn/input";
import { Button } from "../../ui-shadcn/button";
import { Popover, PopoverAnchor, PopoverContent } from "../../ui-shadcn/popover";

export function SettingsQuickSearch(props: { localModelsEnabled?: boolean }) {
	const managedPiAgent = useAtomValue(managedPiAgentEditionAtom);
	const openSettings = useSetAtom(openSettingsAtom);
	const localModelsEnabled = props.localModelsEnabled ?? false;
	const [query, setQuery] = useState("");
	const [open, setOpen] = useState(false);
	const [active, setActive] = useState(0);
	const listId = useId();
	const results = searchSettings(settingsSearchEntries(t, managedPiAgent, localModelsEnabled), query);
	const select = (index: number) => {
		const entry = results[index];
		if (!entry) return;
		setOpen(false);
		openSettings(entry.target);
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverAnchor asChild>
				<div className="relative mx-3 mt-2">
					<Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground" aria-hidden="true" />
					<Input
						role="combobox"
						aria-label={t("settings.search.placeholder")}
						aria-autocomplete="list"
						aria-expanded={open}
						aria-controls={listId}
						aria-activedescendant={open && results[active] ? `${listId}-${active}` : undefined}
						value={query}
						placeholder={t("settings.search.placeholder")}
						className="h-9 pl-9"
						onFocus={() => setOpen(true)}
						onChange={(event) => {
							setQuery(event.target.value);
							setActive(0);
							setOpen(true);
						}}
						onKeyDown={(event) => {
							if (event.key === "Escape") {
								event.preventDefault();
								if (open) event.stopPropagation();
								setOpen(false);
							} else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
								event.preventDefault();
								setOpen(true);
								setActive((current) => (results.length ? (current + (event.key === "ArrowDown" ? 1 : -1) + results.length) % results.length : 0));
							} else if (event.key === "Enter" && open) {
								event.preventDefault();
								select(active);
							}
						}}
					/>
				</div>
			</PopoverAnchor>
			<PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-1" onOpenAutoFocus={(event) => event.preventDefault()} onCloseAutoFocus={(event) => event.preventDefault()}>
				<div id={listId} role="listbox" aria-label={t("settings.search.placeholder")} className="max-h-72 overflow-y-auto">
					{results.length ? (
						results.map((entry, index) => (
							<Button
								key={entry.id}
								id={`${listId}-${index}`}
								role="option"
								aria-selected={index === active}
								tabIndex={-1}
								variant={index === active ? "secondary" : "ghost"}
								className="h-9 w-full justify-between text-control"
								onPointerDown={(event) => event.preventDefault()}
								onPointerMove={() => setActive(index)}
								onClick={() => select(index)}
							>
								{entry.label}
								<ArrowUpRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
							</Button>
						))
					) : (
						<p className="px-3 py-3 text-control text-muted-foreground">{t("settings.search.empty")}</p>
					)}
				</div>
			</PopoverContent>
		</Popover>
	);
}

export function SettingsQuickAccess(props: { localModelsEnabled?: boolean }) {
	const managedPiAgent = useAtomValue(managedPiAgentEditionAtom);
	const openSettings = useSetAtom(openSettingsAtom);
	const localModelsEnabled = props.localModelsEnabled ?? false;
	return (
		<div className="mb-4 flex flex-wrap items-center gap-1.5" aria-label={t("settings.search.quickAccess")}>
			<span className="mr-1 text-control text-muted-foreground">{t("settings.search.quickAccess")}</span>
			{settingsSearchEntries(t, managedPiAgent, localModelsEnabled)
				.slice(0, 4)
				.map((entry) => (
					<Button key={entry.id} variant="outline" size="sm" onClick={() => openSettings(entry.target)}>
						{entry.label}
						<ArrowUpRight className="size-3" aria-hidden="true" />
					</Button>
				))}
		</div>
	);
}
