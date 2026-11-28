import { Code2, Film, Gamepad2, Music2, PenLine } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import { useState } from "react";
import { PROJECT_ICON_IDS, type SidebarProjectAppearance, type ProjectIconId } from "../../../../shared/sidebarProjectAppearance";
import type { Project } from "../../../../shared/types";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import { Button } from "../ui-shadcn/button";
import { Input } from "../ui-shadcn/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";

const { ProjectFolder: Folder, Work: Briefcase, FolderOpen, Browser: Globe } = workspaceIcons;

export const PROJECT_ICONS = { folder: Folder, gamepad: Gamepad2, globe: Globe, pen: PenLine, code: Code2, film: Film, music: Music2, briefcase: Briefcase };

export function ProjectSidebarIcon(props: { appearance?: SidebarProjectAppearance; collapsed?: boolean }) {
	const Icon = props.appearance?.icon ? PROJECT_ICONS[props.appearance.icon] : props.collapsed ? Folder : FolderOpen;
	return <Icon size={14} style={props.appearance?.color ? { color: props.appearance.color } : undefined} aria-hidden="true" />;
}

export function ProjectAppearanceDialog(props: { project: Project; appearance?: SidebarProjectAppearance; saving: boolean; onSave: (choice?: SidebarProjectAppearance) => Promise<boolean>; onClose: () => void }) {
	const [icon, setIcon] = useState<ProjectIconId>(props.appearance?.icon ?? "folder");
	const [color, setColor] = useState(props.appearance?.color ?? "");
	const save = async (choice?: SidebarProjectAppearance) => {
		if (await props.onSave(choice)) props.onClose();
	};
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !props.saving) props.onClose();
			}}
		>
			<DialogContent size="default" className="max-w-md">
				<DialogHeader>
					<DialogTitle>
						{t("sidebar.projectAppearance")} · {props.project.name}
					</DialogTitle>
				</DialogHeader>
				<ProjectAppearanceFields icon={icon} color={color} disabled={props.saving} onIcon={setIcon} onColor={setColor} />
				<div className="flex flex-wrap items-center justify-end gap-2">
					<Button variant="ghost" size="sm" className="mr-auto" disabled={props.saving} onClick={() => void save()}>
						{t("sidebar.projectAppearanceReset")}
					</Button>
					<Button variant="outline" size="sm" disabled={props.saving} onClick={props.onClose}>
						{t("common.cancel")}
					</Button>
					<Button size="sm" disabled={props.saving} onClick={() => void save({ icon, color })}>
						{t("common.save")}
					</Button>
				</div>
			</DialogContent>
		</Dialog>
	);
}

export function ProjectAppearanceFields(props: { icon: ProjectIconId; color: string; disabled?: boolean; colorInputId?: string; onIcon: (icon: ProjectIconId) => void; onColor: (color: string) => void }) {
	return <>
				<div className="grid grid-cols-4 gap-2" role="group" aria-label={t("sidebar.projectIcon")}>
					{PROJECT_ICON_IDS.map((id) => {
						const Icon = PROJECT_ICONS[id];
						return (
							<Button key={id} variant="outline" className={cn("h-14 flex-col gap-1 px-1 text-xs", props.icon === id && "border-primary bg-bg-active")} disabled={props.disabled} aria-pressed={props.icon === id} title={t(`sidebar.projectIcon.${id}`)} onClick={() => props.onIcon(id)}>
								<Icon className="size-4" style={props.color ? { color: props.color } : undefined} />
								<span>{t(`sidebar.projectIcon.${id}`)}</span>
							</Button>
						);
					})}
				</div>
				<div className="flex flex-wrap items-center gap-2">
					<label className="mr-auto text-xs text-text-secondary" htmlFor={props.colorInputId ?? "project-icon-color"}>
						{t("sidebar.projectColor")}
					</label>
					{["", "#4a7854", "#2563eb", "#7c3aed", "#b45309", "#e11d48"].map((value) => (
						<Button key={value} variant="outline" size="icon-sm" className={cn("size-7", props.color === value && "ring-1 ring-primary")} disabled={props.disabled} aria-label={value || t("sidebar.projectAppearanceReset")} aria-pressed={props.color === value} onClick={() => props.onColor(value)}>
							<span className="size-3 rounded-full bg-text-tertiary" style={value ? { backgroundColor: value } : undefined} />
						</Button>
					))}
					<Input id={props.colorInputId ?? "project-icon-color"} type="color" className="h-7 w-9 p-0.5" value={props.color || "#4a7854"} disabled={props.disabled} onChange={(event) => props.onColor(event.target.value)} aria-label={t("sidebar.projectColor")} />
				</div>
	</>;
}
