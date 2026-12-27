import { useAtomValue, useSetAtom } from "jotai";
import { useEffect, useState } from "react";
import { desktopApi } from "../../../desktopApi";
import { t } from "../../../i18n";
import { Button } from "../../ui-shadcn/button";
import { SettingsSection } from "./SettingsStorageTab";
import type { ResourceUpdateBranch } from "./resourceUpdateQueue";
import { checkResourceUpdatesAtom, clearResourceUpdateQueueAtom, pauseResourceUpdateQueueAtom, resourceUpdateBlockedAtom, resourceUpdateStateAtom, runResourceUpdateQueueAtom, switchResourceRegistryAtom } from "./resourceUpdateState";

type Registry = "npm" | "npmmirror";

export function ResourceUpdatesPanel({ managed, registry, onRegistryChange }: {
	managed: boolean;
	registry: Registry;
	onRegistryChange: (registry: Registry) => Promise<boolean>;
}) {
	const switchRegistry = useSetAtom(switchResourceRegistryAtom);
	const state = useAtomValue(resourceUpdateStateAtom);
	const blocked = useAtomValue(resourceUpdateBlockedAtom);
	const check = useSetAtom(checkResourceUpdatesAtom);
	const run = useSetAtom(runResourceUpdateQueueAtom);
	const pause = useSetAtom(pauseResourceUpdateQueueAtom);
	const clearQueue = useSetAtom(clearResourceUpdateQueueAtom);
	const [selection, setSelection] = useState<string[]>([]);
	const available = state.rows.filter((row) => row.status === "available");
	const selected = available.filter((row) => selection.includes(row.id));
	const idle = !state.running && !state.remaining.length && !state.checking;

	useEffect(() => {
		void check(desktopApi, state.branch, managed);
	}, [check, managed, state.branch]);

	function refresh(branch: ResourceUpdateBranch) {
		setSelection([]);
		void check(desktopApi, branch, managed, true);
	}

	return (
		<SettingsSection title={t("settings.resourceUpdates.title")} description={t("settings.resourceUpdates.description")}>
			<div className="mb-3 flex flex-wrap items-center gap-2 text-caption">
				<label className="flex items-center gap-2">
					{t("settings.resourceUpdates.registry")}
					<select className="h-8 rounded-md border border-border bg-background px-2" data-testid="plugin-registry"
						disabled={!idle || blocked} value={registry} onChange={(event) => {
							const value = event.target.value === "npmmirror" ? "npmmirror" : "npm";
							if (value === registry) return;
							setSelection([]);
							void switchRegistry(desktopApi, managed, () => onRegistryChange(value));
						}}>
						<option value="npm">{t("settings.resourceUpdates.official")}</option>
						<option value="npmmirror">{t("settings.resourceUpdates.mirror")}</option>
					</select>
				</label>
				<span className="min-w-48 flex-1 text-muted-foreground">{t("settings.resourceUpdates.registryHint")}</span>
			</div>
			<div className="mb-3 flex flex-wrap items-center gap-2" data-testid="resource-updates-controls">
				<label className="flex items-center gap-2 text-caption">
					{t("settings.resourceUpdates.branch")}
					<select className="h-8 rounded-md border border-border bg-background px-2" value={state.branch} disabled={!idle} onChange={(event) => refresh(event.target.value === "dev" ? "dev" : "main")}>
						<option value="main">main</option>
						<option value="dev">dev</option>
					</select>
				</label>
				<Button size="sm" variant="secondary" loading={state.checking} disabled={!idle} onClick={() => refresh(state.branch)}>{t("settings.resourceUpdates.check")}</Button>
				{state.running ? <Button size="sm" variant="outline" disabled={state.pauseRequested} onClick={pause}>{t(state.pauseRequested ? "settings.resourceUpdates.pausing" : "settings.resourceUpdates.pause")}</Button>
					: state.remaining.length ? <>
						<Button size="sm" disabled={blocked} onClick={() => void run(desktopApi)}>{t("settings.resourceUpdates.resume")}</Button>
						<Button size="sm" variant="outline" onClick={clearQueue}>{t("common.cancel")}</Button>
					</>
						: <>
							<Button size="sm" variant="outline" disabled={blocked || !idle || !selected.length} onClick={() => void run(desktopApi, selected.map((row) => row.id))}>{t("settings.resourceUpdates.selected", { count: selected.length })}</Button>
							<Button size="sm" disabled={blocked || !idle || !available.length} onClick={() => void run(desktopApi, available.map((row) => row.id))}>{t("settings.resourceUpdates.all")}</Button>
						</>}
			</div>
			{blocked && !state.running && !state.checking && <p className="text-caption text-muted-foreground">{t("settings.resourceUpdates.busy")}</p>}
			{state.failed && <p role="alert" className="text-caption text-destructive">{t("settings.resourceUpdates.error")}</p>}
			{state.rows.length > 0 && <ul className="max-h-96 overflow-y-auto divide-y divide-border rounded-lg border border-border" aria-label={t("settings.resourceUpdates.title")}>
				{state.rows.map((row) => {
					const name = row.name || t(`settings.resourceUpdates.kind.${row.kind}`);
					return <li key={row.id} className="flex min-w-0 flex-wrap items-center gap-2 px-3 py-2" data-testid="resource-update-row">
						{row.status === "available" && <input type="checkbox" checked={selection.includes(row.id)} disabled={!idle} aria-label={t("settings.resourceUpdates.select", { name })} onChange={(event) => setSelection((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))} />}
						<div className="min-w-36 flex-1 basis-36">
							<p className="break-all text-sm">{name}</p>
							<p className="break-all text-caption text-muted-foreground">{t(`settings.resourceUpdates.kind.${row.kind}`)}{row.ref ? ` · ${row.ref}` : ""}{row.current || row.latest ? ` · ${row.current ?? "—"} → ${row.latest ?? "—"}` : ""}{row.changed ? ` · ${t("settings.resourceUpdates.files", { count: row.changed })}` : ""}</p>
						</div>
						<span className={row.status === "error" ? "text-caption text-destructive" : "text-caption text-muted-foreground"} aria-live="polite">{t(`settings.resourceUpdates.status.${row.status}`)}</span>
						{row.status === "available" && <Button size="xs" variant="secondary" disabled={!idle || blocked} onClick={() => void run(desktopApi, [row.id])} aria-label={t("settings.resourceUpdates.updateOne", { name })}>{t("settings.updateExtensions")}</Button>}
					</li>;
				})}
			</ul>}
			<p className="mt-2 text-caption text-muted-foreground">{t(managed ? "settings.resourceUpdates.managed" : "settings.resourceUpdates.unmanaged")}</p>
		</SettingsSection>
	);
}
