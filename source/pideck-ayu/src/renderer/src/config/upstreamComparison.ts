import { t } from "../i18n";

/** 本地定制文件即使版本号相同也可能不同，不能把清单差异称为可安装的更新。 */
export function upstreamComparisonText(result: { remoteVersion?: string; hasUpdate: boolean; changedFiles?: string[] }): string {
	return t(result.hasUpdate ? "config.upstream.different" : "config.upstream.same", { version: result.remoteVersion ?? "?", count: result.changedFiles?.length ?? 0 });
}
