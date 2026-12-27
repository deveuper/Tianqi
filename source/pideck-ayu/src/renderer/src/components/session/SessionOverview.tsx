import { useAtomValue } from "jotai";
import { Copy, Folder, FileText } from "lucide-react";
import { projectByIdAtomFamily, sessionRecordByIdAtomFamily, sessionRuntimeBySessionIdAtomFamily } from "../../atoms";
import { isLanWeb } from "../../desktopApi";
import { t } from "../../i18n";
import { writeClipboard } from "../../utils/clipboard";
import { showNotice } from "../../utils/notice";
import { sessionOverview } from "../../utils/sessionOverview";
import { Button } from "../ui-shadcn/button";

function PathRow({ label, path, file }: { label: string; path: string; file?: boolean }) {
	const Icon = file ? FileText : Folder;
	const copy = async () => {
		if (await writeClipboard(path)) showNotice(t("common.copied"));
		else showNotice(t("feedback.copyFailed"), 2000, "error");
	};
	return (
		<div className="flex min-w-0 items-center gap-2">
			<Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
			<div className="min-w-0 flex-1">
				<span className="block text-[11px] text-muted-foreground">{label}</span>
				<bdi className="block truncate select-text text-xs" title={path}>{path}</bdi>
			</div>
			<Button size="icon-xs" variant="ghost" className="shrink-0" aria-label={t("sessionTask.copyPath", { label })} title={t("sessionTask.copyPath", { label })} onClick={copy}><Copy size={13} /></Button>
		</div>
	);
}

export function SessionOverview({ sessionId }: { sessionId: string }) {
	const session = useAtomValue(sessionRecordByIdAtomFamily(sessionId));
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const project = useAtomValue(projectByIdAtomFamily(session?.projectId ?? ""));
	if (!session) return null;
	const view = sessionOverview(session, project, runtime, !isLanWeb);
	return (
		<section data-testid="session-overview" className="min-w-0 space-y-2 text-xs">
			{(view.model || view.context != null || view.todo || view.tool) && (
				<div className="space-y-2 rounded-lg bg-muted/60 p-2.5">
					{view.model && (
						<div className="flex items-baseline gap-2">
							<span className="min-w-0 flex-1 truncate font-medium" title={view.model}>{view.model}</span>
							{view.provider && <span className="max-w-[45%] truncate text-muted-foreground" title={view.provider}>{view.provider}</span>}
						</div>
					)}
					{view.context != null && (
						<div className="flex items-center gap-2 tabular-nums">
							<span className="text-muted-foreground">{t("sessionTask.context")}</span>
							<div aria-hidden className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted-foreground/15">
								<div className="h-full rounded-full bg-primary" style={{ width: Math.min(view.context, 100) + "%" }} />
							</div>
							<span>{view.context}%</span>
						</div>
					)}
					{view.tool && <div className="truncate" title={view.tool}>{t("sessionTask.tool")} · {view.tool}</div>}
					{view.todo && <div>{t("sessionTodo.title")} · {view.todo.done} / {view.todo.total}</div>}
				</div>
			)}
			{view.path && <PathRow label={t("sessionTask.directory")} path={view.path} />}
			{view.references.length > 0 && (
				<details className="space-y-2">
					<summary className="cursor-pointer text-muted-foreground">{t("sessionTask.references")} · {view.references.length}</summary>
					{view.references.map((path) => <PathRow key={path} label={t("sessionTask.reference")} path={path} />)}
				</details>
			)}
			{view.sessionFile && <PathRow label={t("sessionTask.sessionFile")} path={view.sessionFile} file />}
		</section>
	);
}
