import { FolderPlus, Pin, X } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import { useState } from "react";
import type { Project, ProjectEditorInput } from "../../../../shared/types/project";
import type { ProjectIconId, SidebarProjectAppearance } from "../../../../shared/sidebarProjectAppearance";
import { desktopApi } from "../../desktopApi";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { Input } from "../ui-shadcn/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";
import { ProjectAppearanceFields, ProjectSidebarIcon } from "./ProjectAppearanceDialog";

const { ProjectFolder: Folder, FolderOpen } = workspaceIcons;

export function ProjectEditorDialog(props: { project: Pick<Project, "name" | "path" | "referenceFolders" | "environment" | "pinned"> & { id?: string }; appearance?: SidebarProjectAppearance; onSaved: (project: Project) => void; onClose: () => void }) {
	const [name, setName] = useState(props.project.name);
	const [path, setPath] = useState(props.project.path);
	const [references, setReferences] = useState(props.project.referenceFolders ?? []);
	const [icon, setIcon] = useState<ProjectIconId>(props.appearance?.icon ?? "folder");
	const [color, setColor] = useState(props.appearance?.color ?? "");
	const [pinned, setPinned] = useState(props.project.pinned ?? false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const showError = (failure: unknown, folderAction = false) => {
		const detail = String(failure);
		setError(t(detail.includes("PROJECT_PRIMARY_ALREADY_REGISTERED") ? "projectEditor.duplicatePrimary" : /INVALID_PROJECT_PATH|INVALID_PROJECT_(?:PRIMARY|REFERENCE)|INVALID_PROJECT_FOLDER|ENOENT|EACCES/.test(detail) ? "projectEditor.invalidFolder" : folderAction ? "projectEditor.folderActionFailed" : "projectEditor.saveFailed"));
	};
	const addFolder = async () => {
		setBusy(true);
		try {
			const selected = await desktopApi.projects.chooseFolder(props.project.id);
			if (selected && selected.path !== path && !references.includes(selected.path)) setReferences((current) => [...current, selected.path]);
		} catch (failure) { showError(failure, true); }
		finally { setBusy(false); }
	};
	const save = async () => {
		if (busy) return;
		setBusy(true);
		setError("");
		const input: ProjectEditorInput = { id: props.project.id, name, path, referenceFolders: references, pinned, environment: props.project.environment, appearance: { icon, color } };
		try { props.onSaved(await desktopApi.projects.saveEditor(input)); }
		catch (failure) { showError(failure); setBusy(false); }
	};
	return <Dialog open onOpenChange={(open) => { if (!open && !busy) props.onClose(); }}>
		<DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl" data-testid="project-editor">
			<DialogHeader>
				<DialogTitle>{t(props.project.id ? "projectEditor.edit" : "projectEditor.create")}</DialogTitle>
				<DialogDescription>{t("projectEditor.description")}</DialogDescription>
			</DialogHeader>
			<div className="flex items-center gap-3"><ProjectSidebarIcon appearance={{ icon, color }} /><Input data-testid="project-editor-name" value={name} maxLength={120} disabled={busy} placeholder={t("projectEditor.name")} aria-label={t("projectEditor.name")} onChange={(event) => setName(event.target.value)} /></div>
			<ProjectAppearanceFields icon={icon} color={color} disabled={busy} colorInputId="project-editor-color" onIcon={setIcon} onColor={setColor} />
			<div className="space-y-2" role="group" aria-label={t("projectEditor.folders")}>
				{[path, ...references].map((folder, index) => <div key={folder} className="flex items-center gap-2 rounded-lg border border-border p-2" data-testid={index === 0 ? "project-editor-primary" : "project-editor-reference"}>
					<Folder className="size-4 shrink-0 text-muted-foreground" />
					<div className="min-w-0 flex-1"><div className="text-xs font-medium">{t(index === 0 ? "projectEditor.primary" : "projectEditor.reference")}</div><div className="truncate text-xs text-muted-foreground" title={folder}>{folder}</div></div>
					{index > 0 && <Button variant="ghost" size="sm" disabled={busy} onClick={() => { setPath(folder); setReferences([path, ...references.filter((item) => item !== folder)]); }}>{t("projectEditor.setPrimary")}</Button>}
					<Button variant="ghost" size="icon-sm" disabled={busy || !props.project.id || ![props.project.path, ...(props.project.referenceFolders ?? [])].includes(folder)} aria-label={t("projectEditor.browse")} title={t("projectEditor.browse")} onClick={() => void desktopApi.files.open(folder, { projectId: props.project.id!, folderPath: folder }).catch((failure) => showError(failure, true))}><FolderOpen className="size-4" /></Button>
					{index > 0 && <Button variant="ghost" size="icon-sm" disabled={busy} aria-label={t("projectEditor.removeReference")} onClick={() => setReferences((current) => current.filter((item) => item !== folder))}><X className="size-4" /></Button>}
				</div>)}
				<Button variant="outline" size="sm" disabled={busy || references.length >= 32} onClick={() => void addFolder()}><FolderPlus className="size-4" />{t("projectEditor.addFolder")}</Button>
			</div>
			<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pinned} disabled={busy} onChange={(event) => setPinned(event.target.checked)} /><Pin className="size-3.5" />{t("projectEditor.pin")}</label>
			{error && <p className="text-sm text-destructive" role="alert">{error}</p>}
			<DialogFooter><Button variant="outline" disabled={busy} onClick={props.onClose}>{t("common.cancel")}</Button><Button data-testid="project-editor-save" disabled={busy || !name.trim()} onClick={() => void save()}>{t(busy ? "common.saving" : "common.save")}</Button></DialogFooter>
		</DialogContent>
	</Dialog>;
}
