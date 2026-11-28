import { useEffect, useState } from "react";
import { Copy, Play, RefreshCw, TerminalSquare } from "lucide-react";
import type { PiDesktopApi } from "../../../../preload";
import type { TerminalCliProgram, TerminalShell, TerminalShellCandidate, TerminalTab, TerminalTarget } from "../../../../shared/types";
import { t } from "../../i18n";
import { writeClipboard } from "../../utils/clipboard";
import { showNotice } from "../../utils/notice";
import { Button } from "../ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui-shadcn/select";

export function TerminalProgramLauncher({ terminal, target, cwd, shells, onCreated }: { terminal: PiDesktopApi["terminal"]; target: TerminalTarget; cwd: string; shells: TerminalShellCandidate[]; onCreated: (tab: TerminalTab) => void }) {
	const [open, setOpen] = useState(false);
	const [programs, setPrograms] = useState<TerminalCliProgram[]>([]);
	const [revision, setRevision] = useState(0);
	const [loading, setLoading] = useState(false);
	const [launching, setLaunching] = useState(false);
	const [mode, setMode] = useState<"interactive" | "headless">("interactive");
	const [shell, setShell] = useState<TerminalShell | "auto">("auto");
	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		setLoading(true);
		void terminal
			.programs()
			.then((list) => {
				if (!cancelled) setPrograms(list);
			})
			.catch((error) => {
				if (!cancelled) {
					setPrograms([]);
					showNotice(String(error), 4000, "error");
				}
			})
			.finally(() => {
				if (!cancelled) setLoading(false);
			});
		return () => {
			cancelled = true;
		};
	}, [open, terminal, revision]);

	async function launch(program: TerminalCliProgram) {
		if (launching) return;
		setLaunching(true);
		try {
			const tab = await terminal.launch(target, program.id, shell === "auto" ? undefined : shell);
			onCreated(tab);
			setOpen(false);
		} catch (error) {
			showNotice(String(error), 4000, "error");
		} finally {
			setLaunching(false);
		}
	}

	async function copyExample(example: string) {
		try {
			await writeClipboard(example);
			showNotice(t("terminal.copied"), 1200);
		} catch (error) {
			showNotice(String(error), 4000, "error");
		}
	}

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Button variant="ghost" size="sm" className="h-6 shrink-0 gap-1 px-2 text-xs" aria-label={t("terminal.cliLauncher")}>
					<TerminalSquare size={13} />
					{t("terminal.cliLauncher")}
				</Button>
			</PopoverTrigger>
			<PopoverContent side="top" align="start" className="flex max-h-[65vh] w-[min(36rem,85vw)] flex-col gap-2 overflow-y-auto p-3" aria-label={t("terminal.cliLauncher")}>
				<div className="flex items-center gap-2">
					<Button size="sm" variant={mode === "interactive" ? "secondary" : "ghost"} onClick={() => setMode("interactive")}>
						{t("terminal.cliInteractive")}
					</Button>
					<Button size="sm" variant={mode === "headless" ? "secondary" : "ghost"} onClick={() => setMode("headless")}>
						{t("terminal.cliHeadless")}
					</Button>
					<Button className="ml-auto" size="icon-sm" variant="ghost" disabled={loading || launching} title={t("terminal.cliRefresh")} onClick={() => setRevision((value) => value + 1)}>
						<RefreshCw size={14} />
					</Button>
				</div>
				<p className="text-xs text-muted-foreground">{t(mode === "interactive" ? "terminal.cliInteractiveHint" : "terminal.cliHeadlessHint")}</p>
				<div className="break-all text-xs text-muted-foreground" title={cwd}>
					{t("terminal.cliCwd")}: {cwd}
				</div>
				{mode === "interactive" && (
					<Select value={shell} onValueChange={(value) => setShell(value as TerminalShell | "auto")}>
						<SelectTrigger className="h-8" aria-label={t("terminal.selectShell")}>
							<SelectValue />
						</SelectTrigger>
						<SelectContent>
							<SelectItem value="auto">{t("terminal.cliAutoShell")}</SelectItem>
							{shells
								.filter((item) => item.available && !["wsl", "git-bash", "fish"].includes(item.shell))
								.map((item) => (
									<SelectItem key={item.shell} value={item.shell}>
										{item.label}
									</SelectItem>
								))}
						</SelectContent>
					</Select>
				)}
				{loading ? (
					<p className="text-xs text-muted-foreground">{t("terminal.cliDiscovering")}</p>
				) : (
					programs.map((program) => (
						<div key={program.id} data-cli-id={program.id} className="rounded-md border p-2">
							<div className="flex items-center justify-between gap-2">
								<strong className="text-xs">{program.label}</strong>
								{program.source === "codex-desktop" && <span className="text-[11px] text-muted-foreground">{t("terminal.cliCodexDesktop")}</span>}
								<span className="text-xs text-muted-foreground">{t(program.available ? "terminal.cliFound" : "terminal.cliMissing")}</span>
							</div>
							{program.path && <div className="mt-1 break-all font-mono text-[11px] text-muted-foreground">{program.path}</div>}
							{mode === "interactive" ? (
								<Button className="mt-2 h-7 gap-1 text-xs" size="sm" variant="outline" disabled={!program.available || launching} onClick={() => void launch(program)}>
									<Play size={12} />
									{t(["playwright", "agent-browser"].includes(program.id) ? "terminal.cliOpenHelp" : "terminal.cliOpen")}
								</Button>
							) : (
								<div className="mt-2 flex items-start gap-2">
									<code className="min-w-0 flex-1 whitespace-pre-wrap break-all text-xs">
										{program.headlessShell ? "PowerShell: " : ""}
										{program.headlessExample}
									</code>
									<Button variant="outline" size="icon-sm" title={t("terminal.cliCopy")} disabled={!program.available} onClick={() => void copyExample(program.headlessExample)}>
										<Copy size={13} />
									</Button>
								</div>
							)}
						</div>
					))
				)}
			</PopoverContent>
		</Popover>
	);
}
