import { useEffect } from "react";
import { AudioLines, FolderOpen, MessagesSquare, Puzzle, TerminalSquare } from "lucide-react";
import { t } from "../../i18n";
import { markCommandPaletteOnboardingSeen } from "./CommandPaletteOnboarding";
import { Button } from "../ui-shadcn/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";

// Keep the existing profile-scoped dismissal: upgrades do not restart onboarding.
const SEEN_KEY = "pideck:command-palette-onboarding";

function hasSeenGuide() {
	try {
		return localStorage.getItem(SEEN_KEY) === "1";
	} catch {
		return true;
	}
}

const STEPS = [
	{ id: "project", icon: FolderOpen },
	{ id: "model", icon: MessagesSquare },
	{ id: "moa", icon: MessagesSquare },
	{ id: "extensions", icon: Puzzle },
	{ id: "terminal", icon: TerminalSquare },
	{ id: "voice", icon: AudioLines },
] as const;

export function WorkbenchGuide(props: { enabled: boolean; open: boolean; onOpenChange: (open: boolean) => void; onConfigureModels: () => void; onManageExtensions: () => void }) {
	useEffect(() => {
		if (!props.enabled || props.open || hasSeenGuide()) return;
		let timer: number;
		const offer = () => {
			if (hasSeenGuide()) return;
			// Do not cover first-launch model setup or another active dialog.
			if (Array.from(document.querySelectorAll('[role="dialog"]')).some((dialog) => dialog.getClientRects().length > 0)) {
				timer = window.setTimeout(offer, 1000);
				return;
			}
			props.onOpenChange(true);
		};
		timer = window.setTimeout(offer, 2500);
		return () => window.clearTimeout(timer);
	}, [props.enabled, props.open, props.onOpenChange]);

	function close() {
		markCommandPaletteOnboardingSeen();
		props.onOpenChange(false);
	}

	return (
		<Dialog open={props.open} onOpenChange={(open) => open ? props.onOpenChange(true) : close()}>
			<DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-xl" data-testid="workbench-guide">
				<DialogHeader>
					<DialogTitle>{t("help.guide.title")}</DialogTitle>
					<DialogDescription>{t("help.guide.description")}</DialogDescription>
				</DialogHeader>
				<ol className="space-y-4 py-1">
					{STEPS.map(({ id, icon: Icon }, index) => (
						<li key={id} className="flex gap-3">
							<Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
							<div>
								<h3 className="text-sm font-medium">{index + 1}. {t(`help.guide.${id}.title`)}</h3>
								<p className="mt-1 text-xs leading-relaxed text-muted-foreground">{t(`help.guide.${id}.description`)}</p>
							</div>
						</li>
					))}
				</ol>
				<div className="flex flex-wrap gap-2 border-t pt-3">
					<Button size="sm" variant="outline" onClick={() => { close(); props.onConfigureModels(); }}>{t("help.models")}</Button>
					<Button size="sm" variant="outline" onClick={() => { close(); props.onManageExtensions(); }}>{t("help.extensions")}</Button>
				</div>
				<DialogFooter className="items-center gap-2 sm:justify-between">
					<p className="text-xs text-muted-foreground">{t("help.guide.reopen")}</p>
					<div className="flex gap-2">
						<Button variant="ghost" onClick={close}>{t("help.guide.skip")}</Button>
						<Button onClick={close}>{t("help.guide.done")}</Button>
					</div>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
