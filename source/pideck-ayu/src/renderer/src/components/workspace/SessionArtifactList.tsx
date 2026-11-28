import { useMemo, useState } from "react";
import { useAtomValue } from "jotai";
import { Files } from "lucide-react";
import { currentSessionAtom, currentSessionMessagesAtom, projectInventoryByIdAtom } from "../../atoms";
import { t } from "../../i18n";
import { collectSessionArtifacts } from "../../utils/sessionArtifacts";
import { Button } from "../ui-shadcn/button";

export function SessionArtifactList(props: { projectId?: string; onOpen: (path: string) => void }) {
	const session = useAtomValue(currentSessionAtom);
	const messages = useAtomValue(currentSessionMessagesAtom);
	const projects = useAtomValue(projectInventoryByIdAtom);
	const project = props.projectId ? projects[props.projectId] : undefined;
	const [open, setOpen] = useState(false);
	const paths = useMemo(() => (session?.projectId === props.projectId ? collectSessionArtifacts(messages, session?.projectPath ?? project?.path, project?.path) : []), [session, messages, project?.path, props.projectId]);
	return (
		<div className="shrink-0 border-b border-border/30 px-2 py-1">
			<Button size="sm" variant="ghost" className="h-7 gap-1.5 px-2 text-xs" aria-expanded={open} onClick={() => setOpen((value) => !value)} data-testid="session-artifacts">
				<Files size={14} />
				{t("browserPreview.sessionArtifacts")} ({paths.length})
			</Button>
			{open && (
				<div className="max-h-40 overflow-y-auto py-1" data-testid="session-artifact-list">
					{paths.length ? (
						paths.map((path) => (
							<Button key={path} variant="ghost" className="h-auto w-full justify-start whitespace-normal break-all px-2 py-1 text-left font-mono text-xs" onClick={() => props.onOpen(path)} title={path}>
								{path}
							</Button>
						))
					) : (
						<p className="px-2 py-1 text-xs text-muted-foreground">{t("browserPreview.noSessionArtifacts")}</p>
					)}
				</div>
			)}
		</div>
	);
}
