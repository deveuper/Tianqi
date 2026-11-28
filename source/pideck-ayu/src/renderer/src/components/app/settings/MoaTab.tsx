import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { defaultMoaPreferences, normalizeMoaPreferences } from "../../../../../shared/moaPreferences";
import type { MoaConfigSnapshot, MoaPreferences, MoaTemplate } from "../../../../../shared/types";
import { moaCopy as c } from "../../../i18n/moaCopy";
import { Button } from "../../ui-shadcn/button";
import { Input } from "../../ui-shadcn/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { Switch } from "../../ui-shadcn/switch";
import { SettingsSection } from "./SettingsStorageTab";
import { MoaPreferencesEditor } from "./MoaPreferencesEditor";

export type MoaTabHandle = { save: () => Promise<boolean>; reset: () => void };
type Draft = { id: string; name: string; preferences: MoaPreferences; isDefault: boolean };
const empty = (): Draft => ({ id: "code-style", name: "", preferences: defaultMoaPreferences(), isDefault: true });

export const MoaTab = forwardRef<MoaTabHandle, { onDirtyChange?: (dirty: boolean) => void }>(function MoaTab({ onDirtyChange }, ref) {
	const [snapshot, setSnapshot] = useState<MoaConfigSnapshot>({ configPath: "", configured: false, preferences: defaultMoaPreferences(), models: [] });
	const [draft, setDraft] = useState<Draft>(empty);
	const baseline = useRef<Draft>(empty());
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [loaded, setLoaded] = useState(false);
	const dirty = loaded && JSON.stringify(draft) !== JSON.stringify(baseline.current);
	const validation = useMemo(() => normalizeMoaPreferences(draft.preferences, { allowUnconfigured: true }), [draft.preferences]);
	const selectTemplate = useCallback((template: MoaTemplate, defaultId?: string) => {
		const next = { id: template.id, name: template.name, preferences: template.preferences, isDefault: template.id === defaultId };
		baseline.current = next; setDraft(next); setError(""); setNotice("");
	}, []);
	const load = useCallback(async (refresh = false) => {
		setLoading(true); setError("");
		try {
			const next = await window.piDesktop.moa.getConfig(refresh); setSnapshot(next);
			if (!refresh) {
				const selected = next.templates?.find((item) => item.id === next.defaultTemplateId) ?? { id: "legacy", name: c("custom"), preferences: next.preferences };
				selectTemplate(selected, next.defaultTemplateId ?? selected.id); setLoaded(true);
			}
			if (next.error) setError(next.error);
		} catch (cause) { setError(cause instanceof Error ? cause.message : c("error")); }
		finally { setLoading(false); }
	}, [selectTemplate]);
	useEffect(() => { void load(); }, [load]);
	useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);
	const save = useCallback(async () => {
		if (!validation.ok || !draft.name.trim()) { setError(validation.ok ? c("name") : validation.error); return false; }
		setError(""); setNotice("");
		try {
			const saved = await window.piDesktop.moa.saveConfig({ preferences: validation.preferences, templateId: draft.id, templateName: draft.name, setDefault: draft.isDefault });
			setSnapshot((current) => ({ ...current, ...saved }));
			const next = { ...draft, preferences: validation.preferences, isDefault: saved.defaultTemplateId === draft.id };
			baseline.current = next; setDraft(next); setNotice(c("saved")); return true;
		} catch (cause) { setError(cause instanceof Error ? cause.message : c("error")); return false; }
	}, [validation, draft]);
	const reset = useCallback(() => { setDraft(baseline.current); setError(""); setNotice(""); }, []);
	useImperativeHandle(ref, () => ({ save, reset }), [save, reset]);
	const selected = snapshot.templates?.find((item) => item.id === draft.id);
	return <SettingsSection title={c("templates")} description={c("description")}><div className="space-y-4" data-testid="moa-template-settings">
		<div className="flex flex-wrap gap-2"><Select value={draft.id} onValueChange={(id) => { if (dirty) { setError(c("saveFirst")); return; } const template = snapshot.templates?.find((item) => item.id === id); if (template) selectTemplate(template, snapshot.defaultTemplateId); }}><SelectTrigger className="min-w-48" aria-label={c("template")}><SelectValue /></SelectTrigger><SelectContent>{snapshot.templates?.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}{item.id === snapshot.defaultTemplateId ? ` · ${c("default")}` : ""}</SelectItem>)}{!selected ? <SelectItem value={draft.id}>{draft.name || c("custom")}</SelectItem> : null}</SelectContent></Select><Button variant="outline" size="sm" onClick={() => { if (dirty) { setError(c("saveFirst")); return; } setDraft({ id: `custom-${crypto.randomUUID()}`, name: c("custom"), preferences: defaultMoaPreferences(), isDefault: false }); }}><Plus />{c("add")}</Button><Button variant="outline" size="sm" disabled={loading} onClick={() => void load(true)}><RefreshCw className={loading ? "animate-pideck-spin" : ""} />{c("refresh")}</Button></div>
		{loading ? <p role="status" className="text-sm text-muted-foreground">{c("loading")}</p> : null}
		{error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}{notice ? <p role="status" className="text-sm text-muted-foreground">{notice}</p> : null}
		<label className="grid gap-1.5 text-sm">{c("name")}<Input maxLength={80} value={draft.name} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))} /></label>
		<label className="flex items-center justify-between gap-2 text-sm">{c("default")}<Switch checked={draft.isDefault} disabled={snapshot.defaultTemplateId === draft.id} onCheckedChange={(isDefault) => setDraft((current) => ({ ...current, isDefault }))} aria-label={c("default")} /></label>
		{selected?.description ? <p className="text-xs text-muted-foreground">{selected.description}</p> : null}{selected?.recommendation ? <p className="text-xs text-muted-foreground">{c("recommendation")}：{selected.recommendation}</p> : null}
		<p className="text-xs text-muted-foreground">{c("models")}：{snapshot.models.length}</p>
		<MoaPreferencesEditor value={draft.preferences} models={snapshot.models} onChange={(preferences) => setDraft((current) => ({ ...current, preferences }))} />
	</div></SettingsSection>;
});
