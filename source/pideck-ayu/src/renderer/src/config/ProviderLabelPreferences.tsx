import { useState } from "react";
import { useProviderPresentation } from "../hooks/useProviderPresentation";
import { moaCopy as c } from "../i18n/moaCopy";
import { Button } from "../components/ui-shadcn/button";
import { Input } from "../components/ui-shadcn/input";
import { Switch } from "../components/ui-shadcn/switch";

export function ProviderLabelPreferences({ providers }: { providers: string[] }) {
	const { settings, update, ready } = useProviderPresentation();
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const [pending, setPending] = useState(false);
	const [error, setError] = useState("");
	const save = async () => {
		setPending(true);
		setError("");
		try {
			await update((current) => {
				const labels = { ...current.providerDisplayLabels };
				for (const [provider, label] of Object.entries(drafts)) {
					if (label.trim()) labels[provider] = label.trim();
					else delete labels[provider];
				}
				return { providerDisplayLabels: labels };
			});
			setDrafts({});
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : c("error"));
		} finally {
			setPending(false);
		}
	};
	return (
		<details className="rounded-lg border p-3" data-testid="provider-label-preferences">
			<summary className="cursor-pointer text-sm font-medium">{c("providerLabels")}</summary>
			<p className="my-2 text-xs text-muted-foreground">{c("providerLabelsHint")}</p>
			<div className="space-y-2">
				{[...new Set(providers)].map((provider) => (
					<div key={provider} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
						<label className="min-w-0 text-xs">
							<span className="mb-1 block truncate" title={provider}>
								{provider}
							</span>
							<Input maxLength={64} aria-label={`${provider} - ${c("displayName")}`} placeholder={provider} disabled={pending} value={drafts[provider] ?? settings.providerDisplayLabels?.[provider] ?? ""} onChange={(event) => setDrafts((current) => ({ ...current, [provider]: event.target.value }))} />
						</label>
						<label className="flex items-center gap-2 text-xs">
							<span>{c("showLabel")}</span>
							<Switch
								disabled={pending || !ready}
								checked={!settings.hiddenProviderLabels?.includes(provider)}
								aria-label={`${provider} - ${c("showLabel")}`}
								onCheckedChange={(visible) => {
									setPending(true);
									setError("");
									void update((current) => ({ hiddenProviderLabels: visible ? (current.hiddenProviderLabels ?? []).filter((key) => key !== provider) : [...(current.hiddenProviderLabels ?? []), provider] }))
										.catch((cause) => setError(cause instanceof Error ? cause.message : c("error")))
										.finally(() => setPending(false));
								}}
							/>
						</label>
					</div>
				))}
			</div>
			{error ? (
				<p role="alert" className="mt-2 text-xs text-destructive">
					{error}
				</p>
			) : null}
			<Button size="sm" variant="outline" className="mt-3" disabled={pending || !ready || !Object.keys(drafts).length} onClick={() => void save()}>
				{c("saveLabels")}
			</Button>
		</details>
	);
}
