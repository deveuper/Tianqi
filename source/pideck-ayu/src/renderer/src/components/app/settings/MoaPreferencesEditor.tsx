import { useEffect, useState } from "react";
import { Check, ChevronDown, Plus, Trash2, X } from "lucide-react";
import type { AvailableModel, MoaPreferences, MoaRolePreference } from "../../../../../shared/types";
import { moaCopy as c } from "../../../i18n/moaCopy";
import { t } from "../../../i18n";
import { groupModelsByProvider, orderProviderGroups, resolveThinkingPickerLevels, THINKING_LEVELS } from "../../session/sessionPickerOptions";
import { resolveModelDisplayName } from "../../../../../shared/modelDisplayName";
import { useProviderPresentation } from "../../../hooks/useProviderPresentation";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { Button } from "../../ui-shadcn/button";
import { Input } from "../../ui-shadcn/input";
import { Textarea } from "../../ui-shadcn/textarea";
import { Switch } from "../../ui-shadcn/switch";
import { Popover, PopoverContent, PopoverTrigger } from "../../ui-shadcn/popover";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "../../ui-shadcn/command";

function RoleEditor({ role, models, onChange, label, presentation }: { role: MoaRolePreference; models: AvailableModel[]; onChange: (role: MoaRolePreference) => void; label: string; presentation: ReturnType<typeof useProviderPresentation> }) {
	const [open, setOpen] = useState(false);
	const [labelError, setLabelError] = useState("");
	const { settings, update, ready, pending } = presentation;
	const groups = groupModelsByProvider(models);
	const configured = models.find((model) => `${model.provider}/${model.id}` === role.model);
	const thinkingLevels = resolveThinkingPickerLevels({ backend: "pi", configuredPiModel: configured });
	const currentThinking = THINKING_LEVELS.find((level) => level.value === role.thinking);
	return (
		<div className="min-w-0 space-y-2 rounded-md border border-border-subtle p-3">
			<div className="grid gap-2 sm:grid-cols-2">
				<label className="grid min-w-0 gap-1 text-xs text-muted-foreground">
					{c("roleName")}
					<Input value={role.name} maxLength={40} aria-label={`${label} - ${c("roleName")}`} onChange={(event) => onChange({ ...role, name: event.target.value })} />
				</label>
				<div className="grid min-w-0 gap-1 text-xs text-muted-foreground">
					<span>{c("model")}</span>
					<Popover open={open} onOpenChange={setOpen}>
						<PopoverTrigger asChild>
							<Button variant="outline" className="h-9 w-full justify-between truncate font-normal" aria-label={`${label} - ${c("model")}`}>
								<span className="truncate" title={role.model}>
									{configured ? resolveModelDisplayName(configured.name, configured.id) : role.model || c("unset")}
								</span>
								<ChevronDown className="size-3 shrink-0" />
							</Button>
						</PopoverTrigger>
						<PopoverContent className="w-[min(28rem,80vw)] p-0" align="start">
							<Command>
								<CommandInput placeholder={c("search")} />
								<CommandList className="max-h-64">
									<CommandEmpty>{c("empty")}</CommandEmpty>
									<CommandGroup>
										<CommandItem
											value="unset"
											onSelect={() => {
												onChange({ ...role, model: "" });
												setOpen(false);
											}}
										>
											{c("unset")}
										</CommandItem>
									</CommandGroup>
									{orderProviderGroups(Object.keys(groups)).map((provider) => (
										<CommandGroup key={provider} aria-label={settings.providerDisplayLabels?.[provider] || provider}>
											{!settings.hiddenProviderLabels?.includes(provider) && (
												<div className="flex items-center justify-between gap-2 px-2 py-1.5 text-xs font-medium text-muted-foreground" data-testid="moa-provider-label">
													<span className="truncate" title={provider}>
														{settings.providerDisplayLabels?.[provider] || provider}
													</span>
													<button
														type="button"
														disabled={!ready || pending}
														title={c("hideLabel")}
														aria-label={`${provider} - ${c("hideLabel")}`}
														className="rounded p-1 hover:bg-accent"
														onClick={() => void update((current) => ({ hiddenProviderLabels: [...(current.hiddenProviderLabels ?? []), provider] })).catch((cause) => setLabelError(cause instanceof Error ? cause.message : c("error")))}
													>
														<X className="size-3" />
													</button>
												</div>
											)}
											{groups[provider].map((model) => {
												const key = `${model.provider}/${model.id}`;
												return (
													<CommandItem
														key={key}
														value={key}
														keywords={[model.name ?? ""]}
														onSelect={() => {
															onChange({ ...role, model: key });
															setOpen(false);
														}}
													>
														{role.model === key ? <Check className="size-3" /> : null}
														<span className="min-w-0 truncate pl-2" title={key}>
															{resolveModelDisplayName(model.name, model.id)}
														</span>
													</CommandItem>
												);
											})}
										</CommandGroup>
									))}
								</CommandList>
							</Command>
						</PopoverContent>
					</Popover>
					{labelError ? (
						<p role="alert" className="text-destructive">
							{labelError}
						</p>
					) : null}
				</div>
			</div>
			<label className="grid gap-1 text-xs text-muted-foreground">
				<span>{c("thinking")}</span>
				<Select value={role.thinking ?? "auto"} onValueChange={(value) => onChange({ ...role, thinking: value === "auto" ? undefined : (value as MoaRolePreference["thinking"]) })}>
					<SelectTrigger className="h-9" aria-label={`${label} - ${c("thinking")}`}>
						<SelectValue>{currentThinking ? t(currentThinking.labelKey) : c("thinkingAuto")}</SelectValue>
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="auto">{c("thinkingAuto")}</SelectItem>
						{thinkingLevels.map((level) => (
							<SelectItem key={level.value} value={level.value}>
								{level.labelKey ? t(level.labelKey) : (level.label ?? level.value)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				<span>{c("thinkingHint")}</span>
			</label>
			<details>
				<summary className="cursor-pointer text-xs text-muted-foreground">{c("prompt")}</summary>
				<Textarea value={role.prompt ?? ""} maxLength={8000} className="mt-2 min-h-20" aria-label={`${label} - ${c("prompt")}`} onChange={(event) => onChange({ ...role, prompt: event.target.value })} />
			</details>
		</div>
	);
}

export function MoaPreferencesEditor({ value, models, onChange }: { value: MoaPreferences; models: AvailableModel[]; onChange: (value: MoaPreferences) => void }) {
	const presentation = useProviderPresentation();
	const [numberDrafts, setNumberDrafts] = useState<Partial<Record<"rounds" | "tokenBudget" | "timeoutMinutes", string>>>({});
	useEffect(() => {
		setNumberDrafts({ rounds: String(value.rounds ?? 1), tokenBudget: String(value.tokenBudget ?? 60000), timeoutMinutes: String(value.timeoutMinutes ?? 15) });
	}, [value.rounds, value.tokenBudget, value.timeoutMinutes]);
	const updateRole = (key: "reviewer" | "final" | "executor", role: MoaRolePreference) => onChange({ ...value, [key]: role });
	return (
		<div className="space-y-4" data-testid="moa-preferences-editor">
			<div className="space-y-2">
				<div className="flex items-center justify-between">
					<h3 className="text-sm font-semibold">
						{c("proposals")} ({value.proposals.length})
					</h3>
					<Button size="sm" variant="outline" onClick={() => onChange({ ...value, proposals: [...value.proposals, { name: `角色 ${value.proposals.length + 1}`, model: "" }] })}>
						<Plus />
						{c("addRole")}
					</Button>
				</div>
				{value.proposals.map((role, index) => (
					<div key={index} className="flex items-start gap-2">
						<div className="min-w-0 flex-1">
							<RoleEditor presentation={presentation} role={role} models={models} label={`${c("proposals")} ${index + 1}`} onChange={(next) => onChange({ ...value, proposals: value.proposals.map((item, position) => (position === index ? next : item)) })} />
						</div>
						<Button size="icon-sm" variant="ghost" aria-label={c("remove")} disabled={value.proposals.length <= 2} onClick={() => onChange({ ...value, proposals: value.proposals.filter((_item, position) => position !== index) })}>
							<Trash2 />
						</Button>
					</div>
				))}
			</div>
			{(["reviewer", "final", "executor"] as const).map((key) => (
				<div className="space-y-2" key={key}>
					<h3 className="text-sm font-semibold">{c(key)}</h3>
					<RoleEditor presentation={presentation} role={value[key] ?? { name: c(key), model: "" }} models={models} label={c(key)} onChange={(role) => updateRole(key, role)} />
				</div>
			))}
			<div className="grid gap-3 rounded-md border p-3 sm:grid-cols-3">
				{(["rounds", "tokenBudget", "timeoutMinutes"] as const).map((key) => {
					const label = c(key === "rounds" ? "rounds" : key === "tokenBudget" ? "budget" : "timeout");
					const committed = value[key] ?? (key === "rounds" ? 1 : key === "tokenBudget" ? 60000 : 15);
					const draft = numberDrafts[key] ?? String(committed);
					const valid = (text: string) => text.trim() !== "" && Number.isSafeInteger(Number(text)) && (key === "rounds" ? Number(text) === -1 || Number(text) >= 1 : Number(text) >= 0 && Number(text) <= (key === "timeoutMinutes" ? 1440 : 100_000_000));
					return (
						<label className="grid gap-1.5 text-xs" key={key}>
							<span>{label}</span>
							<Input
								type={key === "rounds" ? "text" : "number"}
								inputMode="numeric"
								min={key === "rounds" ? -1 : 0}
								max={key === "timeoutMinutes" ? 1440 : key === "tokenBudget" ? 100_000_000 : undefined}
								aria-label={label}
								aria-invalid={!valid(draft)}
								value={draft}
								onChange={(event) => {
									const text = event.target.value;
									setNumberDrafts((current) => ({ ...current, [key]: text }));
									if (valid(text)) onChange({ ...value, [key]: Number(text) });
								}}
								onBlur={() => {
									if (!valid(draft)) setNumberDrafts((current) => ({ ...current, [key]: String(committed) }));
								}}
							/>
						</label>
					);
				})}
				<label className="flex items-center justify-between gap-3 text-sm sm:col-span-3">
					<span>{c("force")}</span>
					<Switch checked={value.forceRounds !== false} onCheckedChange={(checked) => onChange({ ...value, forceRounds: checked })} aria-label={c("force")} />
				</label>
				<p className="text-xs text-muted-foreground sm:col-span-3">{c("until")}</p>
			</div>
			<p className="text-xs text-muted-foreground">{c("budgetHint")}</p>
			<p className="text-xs text-muted-foreground">{c("decisionHint")}</p>
		</div>
	);
}
