import { useEffect, useMemo, useState } from "react";
import { ExternalLink, Search } from "lucide-react";
import { PROVIDER_PRESETS, type ProviderPreset } from "../../../shared/providerPresets";
import { Button } from "../components/ui-shadcn/button";
import { Input } from "../components/ui-shadcn/input";
import { openDocsInSystemBrowser } from "./ConfigShared";
import { ProviderPresetIcon } from "./ProviderPresetIcon";
import { t, type TranslationKey } from "../i18n";

type PresetGroup = ProviderPreset["group"] | "all";
const PRESET_GROUPS: PresetGroup[] = ["all", "official", "relay", "local", "custom"];
const GROUP_LABELS: Record<PresetGroup, TranslationKey> = {
	all: "config.providerPresetAll",
	official: "config.providerPresetOfficial",
	relay: "config.providerPresetRelay",
	local: "config.providerPresetLocal",
	custom: "config.providerPresetCustom",
};
const API_LABELS: Record<ProviderPreset["api"], string> = {
	"openai-completions": "Chat",
	"openai-responses": "Responses",
	"anthropic-messages": "Anthropic",
	"google-generative-ai": "Gemini",
};

/** Provider defaults only; selecting one leaves credentials and model drafts untouched. */
export function ProviderPresetPicker(props: { disabled?: boolean; initialSelectedId?: string; onSelect: (preset: ProviderPreset) => void }) {
	const [selectedId, setSelectedId] = useState(props.initialSelectedId ?? "");
	const [group, setGroup] = useState<PresetGroup>("all");
	const [query, setQuery] = useState("");
	const [expanded, setExpanded] = useState(!props.initialSelectedId);
	useEffect(() => {
		if (!props.initialSelectedId) return;
		setSelectedId(props.initialSelectedId);
		setExpanded(false);
	}, [props.initialSelectedId]);
	const preset = useMemo(() => PROVIDER_PRESETS.find((item) => item.id === selectedId), [selectedId]);
	const visiblePresets = useMemo(() => {
		const search = query.trim().toLocaleLowerCase();
		return PROVIDER_PRESETS.filter((item) => (group === "all" || item.group === group) && (!search || `${item.name} ${item.id} ${item.api} ${item.baseUrl}`.toLocaleLowerCase().includes(search)));
	}, [group, query]);

	if (preset && !expanded) {
		return (
			<div className="mb-4 flex items-center gap-3 rounded-xl border border-border-subtle px-4 py-3" data-testid="provider-preset-selected">
				<ProviderPresetIcon icon={preset.icon} tint={preset.iconColor} colorKey={preset.name} size={32} />
				<span className="min-w-0 flex-1 truncate text-sm font-medium">{preset.name}</span>
				<Button type="button" variant="ghost" size="icon-sm" aria-label={t("config.providerPresetDocs")} title={t("config.providerPresetDocs")} onClick={openDocsInSystemBrowser(preset.docsUrl)}>
					<ExternalLink size={15} />
				</Button>
				<Button type="button" variant="outline" size="sm" disabled={props.disabled} onClick={() => setExpanded(true)}>
					{t("config.providerPresetChange")}
				</Button>
			</div>
		);
	}
	return (
		<section className="mb-6 rounded-xl border border-border-subtle bg-bg-panel p-5" aria-label={t("config.providerPresetLabel")}>
			<div className="mb-2 flex items-center justify-between gap-2">
				<strong className="text-sm font-semibold text-text-primary">{t("config.providerPresetLabel")}</strong>
				<span className="text-[11px] tabular-nums text-text-tertiary">
					{PROVIDER_PRESETS.length} {t("config.providerPresetCount")}
				</span>
			</div>
			<div className="flex items-center gap-2">
				<label className="relative min-w-0 flex-1">
					<Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-text-tertiary" aria-hidden="true" />
					<Input data-testid="provider-preset-search" aria-label={t("config.providerPresetSearch")} className="h-9 pl-8" placeholder={t("config.providerPresetSearch")} value={query} onChange={(event) => setQuery(event.target.value)} disabled={props.disabled} />
				</label>
				{preset && (
					<Button type="button" variant="outline" size="sm" className="h-9 shrink-0" disabled={props.disabled} onClick={openDocsInSystemBrowser(preset.docsUrl)}>
						<ExternalLink size={13} aria-hidden="true" />
						{t("config.providerPresetDocs")}
					</Button>
				)}
			</div>
			<div className="my-2.5 flex gap-1 overflow-x-auto pb-0.5" role="group" aria-label={t("config.providerPresetGroups")}>
				{PRESET_GROUPS.map((item) => (
					<button
						key={item}
						type="button"
						aria-pressed={group === item}
						className={`shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${group === item ? "bg-foreground text-background" : "text-text-secondary hover:bg-bg-hover"}`}
						onClick={() => setGroup(item)}
					>
						{t(GROUP_LABELS[item])}
					</button>
				))}
			</div>
			<div className="grid max-h-[360px] grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2 overflow-y-auto pr-1" data-testid="provider-preset-grid">
				{visiblePresets.map((item) => (
					<button
						key={item.id}
						type="button"
						data-testid="provider-preset-card"
						aria-pressed={selectedId === item.id}
						className={`flex h-11 min-w-0 items-center gap-2.5 rounded-lg border px-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${selectedId === item.id ? "border-primary bg-primary/10" : "border-transparent bg-muted/60 hover:border-border-subtle hover:bg-muted"}`}
						title={`${item.name} · ${API_LABELS[item.api]}`}
						disabled={props.disabled}
						onClick={() => {
							setSelectedId(item.id);
							setExpanded(false);
							props.onSelect(item);
						}}
					>
						<ProviderPresetIcon icon={item.icon} tint={item.iconColor} colorKey={item.name} />
						<span className="min-w-0 flex-1">
							<span className="block truncate text-[13px] font-medium text-text-primary">{item.name}</span>
						</span>
					</button>
				))}
				{visiblePresets.length === 0 && <p className="col-span-full py-7 text-center text-xs text-text-tertiary">{t("config.providerPresetNoResults")}</p>}
			</div>
			<p className="mt-2 text-[11px] leading-relaxed text-text-tertiary">{t("config.providerPresetHint")}</p>
		</section>
	);
}
