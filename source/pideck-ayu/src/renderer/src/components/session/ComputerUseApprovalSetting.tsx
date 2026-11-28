import { useComputerUseApproval } from "../../hooks/useComputerUseApproval";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { SettingSwitchRow } from "../app/settings/SettingRows";

/** Consent policy is saved immediately; extension installation remains a separate setting. */
export function ComputerUseApprovalSetting() {
	const approval = useComputerUseApproval();
	return (
		<div className="rounded-lg border border-border-subtle px-3 py-2">
			<SettingSwitchRow title={t("security.computerAutoApproveTitle")} description={t("security.computerAutoApproveHint")} checked={approval.checked} disabled={!approval.ready || approval.saving} onChange={(enabled) => void approval.setEnabled(enabled)} />
			<p className="pb-1 text-caption text-muted-foreground" role="status">
				{t(approval.saving ? "security.computerAutoApproveSaving" : "security.computerAutoApproveImmediate")}
			</p>
			{approval.error && (
				<div className="flex items-center justify-between gap-2 text-caption text-destructive" role="alert">
					<span>{t(approval.error === "load" ? "security.computerAutoApproveLoadFailed" : "security.computerAutoApproveSaveFailed")}</span>
					{approval.error === "load" && (
						<Button variant="ghost" size="sm" onClick={() => void approval.refresh()}>
							{t("common.retry")}
						</Button>
					)}
				</div>
			)}
		</div>
	);
}
