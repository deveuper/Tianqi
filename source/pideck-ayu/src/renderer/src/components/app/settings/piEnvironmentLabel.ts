import type { AppInfo, AppSettings, PiInstallStatus } from "../../../../../shared/types";
import { t } from "../../../i18n";

type PiEnvironmentProps = {
	appInfo: AppInfo;
	draft: AppSettings;
	piStatus: PiInstallStatus | null;
	piChecking: boolean;
};

export function piEnvironmentLabel({ appInfo, draft, piStatus, piChecking }: PiEnvironmentProps): string {
	if (piChecking) return t("settings.detecting");
	if (piStatus && !piStatus.installed) return t("settings.piMissing");

	// 受管内核版本来自槽位元数据，不能据此判断 CLI 可用，也不能套用到 WSL 或自定义路径。
	const version = appInfo.managedDistribution && !draft.wslEnabled && !draft.customPiPath?.trim() ? appInfo.piVersion?.trim() : undefined;
	if (piStatus?.installed) {
		if (version && piStatus.version && version !== piStatus.version) {
			return t("settings.piCoreVersionMismatch", { version, detected: piStatus.version });
		}
		return t("settings.foundPi", { version: piStatus.version || version || "pi" });
	}
	return version ? t("settings.piCoreVersionUnchecked", { version }) : t("settings.piEnvironmentUnchecked");
}
