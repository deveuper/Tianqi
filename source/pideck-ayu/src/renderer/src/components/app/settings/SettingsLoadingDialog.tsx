import { useRef } from "react";
import { Loader2, X } from "lucide-react";
import { t } from "../../../i18n";
import { Button } from "../../ui-shadcn/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../ui-shadcn/dialog";

/** Keep first-open lazy loading visible and cancellable without stealing focus on handoff. */
export function SettingsLoadingDialog({ onDismiss }: { onDismiss: () => void }) {
	const dismissed = useRef(false);
	const opener = useRef(typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (open) return;
				dismissed.current = true;
				onDismiss();
			}}
		>
			<DialogContent
				showCloseButton={false}
				onCloseAutoFocus={(event) => {
					// This overlay has no DialogTrigger. Restore the actual opener only on
					// dismissal; the loaded settings dialog owns focus during handoff.
					event.preventDefault();
					if (dismissed.current && opener.current?.isConnected) opener.current.focus({ preventScroll: true });
				}}
			>
				<DialogHeader>
					<DialogTitle>{t("settings.title")}</DialogTitle>
					<DialogDescription className="sr-only">{t("common.loading")}</DialogDescription>
				</DialogHeader>
				<DialogClose asChild>
					<Button className="absolute top-3 right-3" variant="ghost" size="icon" aria-label={t("common.close")} title={t("common.close")}>
						<X className="size-4" />
					</Button>
				</DialogClose>
				<div role="status" className="flex min-h-24 items-center justify-center gap-2 text-text-secondary">
					<Loader2 aria-hidden="true" className="size-4 animate-pideck-spin" />
					{t("common.loading")}
				</div>
			</DialogContent>
		</Dialog>
	);
}
