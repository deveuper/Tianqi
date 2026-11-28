import { useEffect, useState } from "react";
import { RefreshCw, Save } from "lucide-react";
import { defaultMoaPreferences } from "../../../../shared/moaPreferences";
import type { MoaConfigSnapshot, MoaPreferences, MoaSaveRequest } from "../../../../shared/types";
import { moaCopy as c } from "../../i18n/moaCopy";
import { composerMoaScope } from "../../utils/composerMoaScope";
import { MoaPreferencesEditor } from "../app/settings/MoaPreferencesEditor";
import { Button } from "../ui-shadcn/button";
import { Input } from "../ui-shadcn/input";
import { Switch } from "../ui-shadcn/switch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui-shadcn/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";

export function MoaConfigDialog({
	sessionId,
	projectPath,
	initialPreferences,
	initialImplement = false,
	onClose,
	onPrepare,
}: {
	sessionId: string;
	projectPath?: string;
	initialPreferences?: MoaPreferences;
	initialImplement?: boolean;
	onClose: () => void;
	onPrepare: (preferences: MoaPreferences, implement: boolean) => void | Promise<void>;
}) {
	const [snapshot, setSnapshot] = useState<MoaConfigSnapshot>();
	const [preferences, setPreferences] = useState<MoaPreferences>(initialPreferences ?? defaultMoaPreferences);
	const [scope, setScope] = useState<"turn" | "session" | "project" | "global">("turn");
	const [templateId, setTemplateId] = useState("");
	const [templateName, setTemplateName] = useState("");
	const [implement, setImplement] = useState(initialImplement);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const readScope = composerMoaScope(sessionId, projectPath);
	const canSaveSession = readScope?.sessionId !== undefined;
	useEffect(() => {
		let cancelled = false;
		void window.piDesktop.moa
			.getConfig(false, composerMoaScope(sessionId, projectPath))
			.then((next) => {
				if (cancelled) return;
				setSnapshot(next);
				setPreferences(initialPreferences ?? next.preferences);
				setTemplateId(next.defaultTemplateId ?? "");
				setTemplateName(next.templates?.find((item) => item.id === next.defaultTemplateId)?.name ?? c("custom"));
				setError(next.error ?? "");
			})
			.catch((cause) => {
				if (!cancelled) setError(cause instanceof Error ? cause.message : c("error"));
			});
		return () => {
			cancelled = true;
		};
	}, [sessionId, projectPath, initialPreferences]);
	const request = (): MoaSaveRequest => {
		if (scope === "session" && !canSaveSession) throw new Error(c("sessionAfterFirst"));
		return { preferences, ...(scope === "session" ? { scope: { sessionId } } : scope === "project" ? { scope: { projectPath } } : { templateId, templateName }) };
	};
	const operate = async (action: () => Promise<void>) => {
		if (busy) return;
		setBusy(true);
		setError("");
		setNotice("");
		try {
			await action();
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : c("error"));
		} finally {
			setBusy(false);
		}
	};
	const save = async () => {
		const saved = await window.piDesktop.moa.saveConfig(request());
		setSnapshot((current) => (current ? { ...current, ...saved } : undefined));
		setNotice(c("saved"));
	};
	const saveAsTemplate = async () => {
		const id = `custom-${crypto.randomUUID()}`;
		const saved = await window.piDesktop.moa.saveConfig({ preferences, templateId: id, templateName });
		setSnapshot((current) => (current ? { ...current, templates: saved.templates, defaultTemplateId: saved.defaultTemplateId } : undefined));
		setTemplateId(id);
		setNotice(c("saved"));
	};
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !busy) onClose();
			}}
		>
			<DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl" data-testid="moa-config-dialog">
				<DialogHeader>
					<DialogTitle>{c("configure")}</DialogTitle>
					<DialogDescription>{c("description")}</DialogDescription>
				</DialogHeader>
				<div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
					{error ? (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					) : null}
					{notice ? (
						<p role="status" className="text-sm text-muted-foreground">
							{notice}
						</p>
					) : null}
					{!snapshot ? (
						<p className="text-sm text-muted-foreground">{c("loading")}</p>
					) : (
						<>
							<div className="flex flex-wrap items-center gap-2">
								<Select
									value={templateId}
									onValueChange={(id) => {
										const template = snapshot.templates?.find((item) => item.id === id);
										if (template) {
											setTemplateId(id);
											setTemplateName(template.name);
											setPreferences(template.preferences);
										}
									}}
								>
									<SelectTrigger className="min-w-44" aria-label={c("template")}>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{snapshot.templates?.map((item) => (
											<SelectItem key={item.id} value={item.id}>
												{item.name}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Select value={scope} onValueChange={(next) => setScope(next as typeof scope)}>
									<SelectTrigger className="min-w-36" aria-label={c("scope")}>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{(["turn", "session", "project", "global"] as const).map((kind) => (
											<SelectItem key={kind} value={kind} disabled={(kind === "session" && !canSaveSession) || (kind === "project" && !projectPath)}>
												{c(kind)}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
								<Button
									size="icon-sm"
									variant="ghost"
									disabled={busy}
									title={c("refresh")}
									aria-label={c("refresh")}
									onClick={() =>
										void operate(async () => {
											const next = await window.piDesktop.moa.getConfig(true, readScope);
											setSnapshot(next);
										})
									}
								>
									<RefreshCw />
								</Button>
							</div>
							{!canSaveSession && <p className="text-xs text-muted-foreground">{c("sessionAfterFirst")}</p>}
							<p className="text-xs text-muted-foreground">
								{c("source")}：{c(snapshot.source === "session" ? "session" : snapshot.source === "project" ? "project" : "global")}
							</p>
							<label className="grid gap-1.5 text-sm">
								{c("name")}
								<Input value={templateName} maxLength={80} onChange={(event) => setTemplateName(event.target.value)} />
							</label>
							<div className="flex flex-wrap gap-2">
								<Button size="sm" variant="outline" disabled={busy} onClick={() => void operate(saveAsTemplate)}>
									<Save />
									{c("saveAs")}
								</Button>
								{scope === "session" || scope === "project" ? (
									<Button
										size="sm"
										variant="ghost"
										disabled={busy}
										onClick={() =>
											void operate(async () => {
												const saved = await window.piDesktop.moa.saveConfig({ scope: request().scope, clearOverride: true });
												setSnapshot((current) => (current ? { ...current, ...saved } : undefined));
												setPreferences(saved.preferences);
												setNotice(c("saved"));
											})
										}
									>
										{c("inherit")}
									</Button>
								) : null}
							</div>
							<MoaPreferencesEditor value={preferences} models={snapshot.models} onChange={setPreferences} />
							<p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">{c("configurationHint")}</p>
							<label className="flex items-center justify-between gap-3 text-sm">
								{c("implement")}
								<Switch checked={implement} aria-label={c("implement")} onCheckedChange={setImplement} />
							</label>
							<p className="text-xs text-muted-foreground">{c("readOnly")}</p>
						</>
					)}
				</div>
				<DialogFooter>
					<Button variant="ghost" disabled={busy} onClick={onClose}>
						{c("close")}
					</Button>
					{scope !== "turn" ? (
						<Button variant="outline" disabled={busy || !snapshot} onClick={() => void operate(save)}>
							{c("saveScope")}
						</Button>
					) : null}
					<Button
						disabled={busy || !snapshot}
						onClick={() =>
							void operate(async () => {
								await onPrepare(preferences, implement);
								onClose();
							})
						}
					>
						{c("prepare")}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
