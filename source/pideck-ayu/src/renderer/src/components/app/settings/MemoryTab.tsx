import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Brain, Download, FileText, FolderOpen, PackagePlus, Save, Upload } from "lucide-react";
import { Button } from "../../ui-shadcn/button";
import { SettingsSection } from "./SettingsStorageTab";
import { t } from "../../../i18n";
import { desktopApi } from "../../../desktopApi";

export type MemoryTabHandle = { save: () => Promise<boolean>; reset: () => void };

export const MemoryTab = forwardRef<MemoryTabHandle, { onDirtyChange?: (dirty: boolean) => void }>(function MemoryTab({ onDirtyChange }, ref) {
	const [content, setContent] = useState("");
	const [configDir, setConfigDir] = useState("");
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [installingMemoryExtension, setInstallingMemoryExtension] = useState(false);
	const [memoryExtensionInstalled, setMemoryExtensionInstalled] = useState(false);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const baseline = useRef("");
	const hasLoaded = useRef(false);
	const dirty = hasLoaded.current && content !== baseline.current;

	const load = useCallback(async () => {
		setLoading(true);
		setError("");
		try {
			const [memory, directory] = await Promise.all([desktopApi.config.getAppendSystem(), desktopApi.config.getConfigDir()]);
			baseline.current = memory.raw;
			hasLoaded.current = true;
			setContent(memory.raw);
			setConfigDir(directory);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setLoading(false);
		}
	}, []);
	useEffect(() => {
		void load();
	}, [load]);
	useEffect(() => {
		void desktopApi.extensions
			.list()
			.then(({ extensions }) => setMemoryExtensionInstalled(extensions.some((extension) => extension.packageName === "pi-memory" || extension.source === "npm:pi-memory")))
			.catch(() => undefined);
	}, []);
	useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

	const save = useCallback(async () => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const result = await desktopApi.config.saveRaw("APPEND_SYSTEM.md", content);
			if (!result.valid) throw new Error(result.error ?? t("settings.memory.saveError"));
			baseline.current = content;
			setNotice(t("settings.memory.saved"));
			return true;
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.saveError"));
			return false;
		} finally {
			setBusy(false);
		}
	}, [content]);
	const reset = useCallback(() => {
		setContent(baseline.current);
		setError("");
		setNotice("");
	}, []);
	useImperativeHandle(ref, () => ({ save, reset }), [save, reset]);

	const importFile = async () => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const imported = await desktopApi.memory.importFile();
			if (!imported.cancelled) {
				setContent(imported.content);
				setNotice(t("settings.memory.imported", { path: imported.path }));
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.importError"));
		} finally {
			setBusy(false);
		}
	};

	const exportFile = async () => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const exported = await desktopApi.memory.exportFile(content);
			if (!exported.cancelled) setNotice(t("settings.memory.exported", { path: exported.path ?? "" }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.exportError"));
		} finally {
			setBusy(false);
		}
	};

	const installMemoryExtension = async () => {
		setBusy(true);
		setInstallingMemoryExtension(true);
		setError("");
		setNotice("");
		try {
			await desktopApi.extensions.install("npm:pi-memory");
			setMemoryExtensionInstalled(true);
			setNotice(t("settings.memory.extensionInstalled"));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.extensionInstallError"));
		} finally {
			setInstallingMemoryExtension(false);
			setBusy(false);
		}
	};

	const openMemoryFolder = async () => {
		setBusy(true);
		setError("");
		try {
			const error = await desktopApi.memory.openFolder();
			if (error) throw new Error(error);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.openFolderError"));
		} finally {
			setBusy(false);
		}
	};

	const exportBundle = async () => {
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const result = await desktopApi.memory.exportBundle();
			if (!result.cancelled) setNotice(t("settings.memory.bundleExported", { path: result.path ?? "", files: result.files ?? 0 }));
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.bundleExportError"));
		} finally {
			setBusy(false);
		}
	};

	const importBundle = async () => {
		if (!window.confirm(t("settings.memory.bundleImportConfirm"))) return;
		setBusy(true);
		setError("");
		setNotice("");
		try {
			const result = await desktopApi.memory.importBundle();
			if (!result.cancelled) {
				setNotice(t("settings.memory.bundleImported", { imported: result.imported, overwritten: result.overwritten, backup: result.backupPath ?? t("settings.memory.noBackupNeeded") }));
			}
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : t("settings.memory.bundleImportError"));
		} finally {
			setBusy(false);
		}
	};

	return (
		<div className="min-w-0">
			<SettingsSection title={t("settings.memory.agentTitle")} description={t("settings.memory.agentDescription")}>
				<div className="space-y-3">
					<p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">{t("settings.memory.agentBehavior")}</p>
					{configDir ? (
						<p className="break-all text-xs text-muted-foreground">
							{t("settings.memory.agentPath")}: <code>{`${configDir.replace(/[\\/]+$/, "")}\\memory`}</code>
						</p>
					) : null}
					<div className="flex flex-wrap gap-2">
						<Button variant={memoryExtensionInstalled ? "outline" : "default"} size="sm" onClick={() => void installMemoryExtension()} disabled={loading || busy || memoryExtensionInstalled} loading={installingMemoryExtension}>
							{memoryExtensionInstalled ? <Brain /> : <PackagePlus />}
							{memoryExtensionInstalled ? t("settings.memory.extensionInstalledLabel") : t("settings.memory.installExtension")}
						</Button>
						<Button variant="outline" size="sm" onClick={() => void openMemoryFolder()} disabled={loading || busy}>
							<FolderOpen />
							{t("settings.memory.openFolder")}
						</Button>
						<Button variant="outline" size="sm" onClick={() => void importBundle()} disabled={loading || busy}>
							<Upload />
							{t("settings.memory.importBundle")}
						</Button>
						<Button variant="outline" size="sm" onClick={() => void exportBundle()} disabled={loading || busy}>
							<Download />
							{t("settings.memory.exportBundle")}
						</Button>
					</div>
				</div>
			</SettingsSection>
			<SettingsSection title={t("settings.memory.title")} description={t("settings.memory.description")}>
				<div className="space-y-3">
					<p className="rounded-md bg-muted/50 p-3 text-sm text-muted-foreground">{t("settings.memory.behavior")}</p>
					{configDir ? (
						<p className="break-all text-xs text-muted-foreground">
							{t("settings.memory.path")}: <code>{`${configDir.replace(/[\\/]+$/, "")}\\APPEND_SYSTEM.md`}</code>
						</p>
					) : null}
					<label className="grid gap-1.5 text-sm">
						<span>{t("settings.memory.content")}</span>
						<textarea
							className="min-h-[22rem] w-full resize-y rounded-md border border-input bg-background px-3 py-2 font-mono text-sm leading-6 outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
							value={content}
							maxLength={100_000}
							disabled={loading || busy}
							aria-label={t("settings.memory.content")}
							onChange={(event) => {
								setContent(event.target.value);
								setNotice("");
							}}
						/>
					</label>
					<div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
						<div className="flex flex-wrap gap-2">
							<Button variant="outline" size="sm" onClick={() => void importFile()} disabled={loading || busy}>
								<Upload />
								{t("settings.memory.import")}
							</Button>
							<Button variant="outline" size="sm" onClick={() => void exportFile()} disabled={loading || busy}>
								<Download />
								{t("settings.memory.export")}
							</Button>
							<Button variant="ghost" size="sm" onClick={() => void load()} disabled={loading || busy}>
								<FileText />
								{t("settings.memory.reload")}
							</Button>
						</div>
						<Button onClick={() => void save()} loading={busy || loading}>
							<Save />
							{t("settings.memory.save")}
						</Button>
					</div>
					{error ? (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					) : null}
					{notice ? (
						<p role="status" className="break-all text-sm text-emerald-700 dark:text-emerald-400">
							{notice}
						</p>
					) : null}
				</div>
			</SettingsSection>
		</div>
	);
});
