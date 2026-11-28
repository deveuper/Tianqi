import { Copy, Link2, Fingerprint, ScrollText, SquareArrowOutUpRight } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import { desktopApi } from "../../desktopApi";
import { showNotice } from "../../utils/notice";
import { copyTextWithCopiedNotice } from "../../utils/clipboardNotice";
import { t } from "../../i18n";
import { sidebarSectionCopy } from "./sidebarSectionCopy";
import { DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "../ui-shadcn/dropdown-menu";

const { FolderOpen } = workspaceIcons;

/** Shared historical/live session actions resolve paths by stable catalog id. */
export function SessionContextExtras({ sessionId, agentId, copySession, copyPath, disabled, canCopy = true }: { sessionId: string; agentId?: string; copySession: () => void; copyPath: () => void; disabled?: boolean; canCopy?: boolean }) {
	const copy = sidebarSectionCopy();
	const perform = async (action: "projectPath" | "logPath" | "reveal" | "window") => {
		try {
			if (action === "window") {
				await desktopApi.sessions.openWindow(sessionId);
				return;
			}
			const paths = await desktopApi.sessions.contextPaths(sessionId);
			if (action === "reveal") await desktopApi.files.openFileManager(paths.projectPath);
			else await copyTextWithCopiedNotice(paths[action]);
		} catch (error) {
			showNotice(String(error));
		}
	};
	return (
		<>
			<DropdownMenuSub>
				<DropdownMenuSubTrigger disabled={disabled}>
					<Copy className="size-3.5" />
					{copy.copy}
				</DropdownMenuSubTrigger>
				<DropdownMenuSubContent>
					{canCopy && (
						<DropdownMenuItem onSelect={copySession}>
							<Copy className="size-3.5" />
							{t("menu.copySession")}
						</DropdownMenuItem>
					)}
					<DropdownMenuItem onSelect={() => void perform("projectPath")}>
						<FolderOpen className="size-3.5" />
						{copy.projectPath}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={copyPath}>
						<Link2 className="size-3.5" />
						{t("menu.copySessionFilePath")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => void copyTextWithCopiedNotice(sessionId)}>
						<Fingerprint className="size-3.5" />
						{copy.sessionId}
					</DropdownMenuItem>
					{agentId && (
						<DropdownMenuItem onSelect={() => void copyTextWithCopiedNotice(agentId)}>
							<Fingerprint className="size-3.5" />
							{t("menu.copyAgentId")}
						</DropdownMenuItem>
					)}
					<DropdownMenuItem onSelect={() => void perform("logPath")}>
						<ScrollText className="size-3.5" />
						{copy.logPath}
					</DropdownMenuItem>
				</DropdownMenuSubContent>
			</DropdownMenuSub>
			<DropdownMenuItem disabled={disabled} onSelect={() => void perform("reveal")}>
				<FolderOpen className="size-3.5" />
				{copy.reveal}
			</DropdownMenuItem>
			<DropdownMenuItem disabled={disabled} onSelect={() => void perform("window")}>
				<SquareArrowOutUpRight className="size-3.5" />
				{copy.newWindow}
			</DropdownMenuItem>
		</>
	);
}
