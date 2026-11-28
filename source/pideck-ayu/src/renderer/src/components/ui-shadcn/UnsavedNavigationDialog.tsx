import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "./alert-dialog";
import { t } from "../../i18n";
import type { useUnsavedNavigation } from "../../hooks/useUnsavedNavigation";

/** Shared three-choice prompt for settings, providers and plugin configuration. */
export function UnsavedNavigationDialog({ navigation }: { navigation: ReturnType<typeof useUnsavedNavigation> }) {
	return (
		<AlertDialog open={navigation.open} onOpenChange={(open) => !open && navigation.cancel()}>
			<AlertDialogContent>
				<AlertDialogHeader>
					<AlertDialogTitle>{t("settings.unsavedTitle")}</AlertDialogTitle>
					<AlertDialogDescription>{t("settings.unsavedNavigationMessage")}</AlertDialogDescription>
					{navigation.error !== null && (
						<p role="alert" className="text-control text-destructive">
							{navigation.error || t("config.saveFailed")}
						</p>
					)}
				</AlertDialogHeader>
				<AlertDialogFooter>
					<AlertDialogCancel disabled={navigation.saving} onClick={navigation.cancel}>
						{t("settings.continueEditing")}
					</AlertDialogCancel>
					<AlertDialogAction
						disabled={navigation.saving}
						className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
						onClick={(event) => {
							event.preventDefault();
							void navigation.discard();
						}}
					>
						{t("settings.discardChanges")}
					</AlertDialogAction>
					<AlertDialogAction
						disabled={navigation.saving}
						onClick={(event) => {
							event.preventDefault();
							void navigation.save();
						}}
					>
						{navigation.saving ? t("common.saving") : t("settings.saveAndContinue")}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
