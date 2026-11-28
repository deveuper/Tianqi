import type { ReactElement, ReactNode } from "react";
import type { AppInfo } from "../../../../shared/types";
import { formatI18nDateTime, t } from "../../i18n";
import { MorphPopover, MorphPopoverContent, MorphPopoverTrigger } from "../motion/popover-morph";
import { AnimatedBadge } from "../motion/animated-badge";
import { DeveAgentMark } from "./DeveAgentMark";

interface AboutPopoverProps {
	appInfo: AppInfo;
	children: ReactElement;
}

/** Local edition identity and runtime details; publishing links await this edition's own source. */
export function AboutPopover(props: AboutPopoverProps) {
	const info = props.appInfo;
	return (
		<MorphPopover>
			<MorphPopoverTrigger>{props.children}</MorphPopoverTrigger>
			<MorphPopoverContent side="bottom" align="start" sideOffset={10} radius={16} className="w-72 overflow-hidden">
				<div className="flex flex-col gap-3 p-4">
					<div className="flex items-center gap-3">
						<DeveAgentMark size={40} />
						<div className="min-w-0 flex-1">
							<div className="text-lg font-semibold leading-tight text-foreground">天启</div>
							<div className="font-mono text-[11px] leading-tight tabular-nums text-muted-foreground">v{info.version}</div>
						</div>
						{info.devBranch && (
							<AnimatedBadge status="warning" size="sm" bare>
								{t("about.devBranch")}: {info.devBranch}
							</AnimatedBadge>
						)}
					</div>
					<p className="text-xs leading-relaxed text-muted-foreground">{t("about.description")}</p>
					<div className="flex flex-col gap-1.5">
						<BlockLabel>{t("about.runtimeInfo")}</BlockLabel>
						<VersionRow label="Pi Agent" value={info.piVersion} />
						<VersionRow label={t("about.piAiVersion")} value={info.piAiVersion} />
						<p className="font-mono text-[10px] tabular-nums text-muted-foreground/70">{t("about.runtimeStack", { electron: info.electronVersion ?? "—", chromium: info.chromeVersion ?? "—", node: info.nodeVersion ?? "—" })}</p>
					</div>
					{(info.buildTime || info.installedAt) && (
						<div className="flex flex-col gap-1.5">
							<BlockLabel>{t("about.timestamps")}</BlockLabel>
							{info.buildTime && <TimeRow label={t("about.buildTime")} value={info.buildTime} />}
							{info.installedAt && <TimeRow label={t("about.installedAt")} value={info.installedAt} />}
						</div>
					)}
				</div>
			</MorphPopoverContent>
		</MorphPopover>
	);
}

/** 区块小标题（运行时 / 时间），大写跟踪线样式。 */
function BlockLabel(props: { children: ReactNode }) {
	return <div className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground/70">{props.children}</div>;
}

/** 单行「标签 — 等宽值」：label 左对齐灰字，value 右侧等宽数字；值缺失显示 —。 */
function VersionRow(props: { label: string; value: string | undefined }) {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<span className="truncate text-xs text-muted-foreground">{props.label}</span>
			<span className="shrink-0 font-mono text-xs tabular-nums text-foreground">{props.value ?? "—"}</span>
		</div>
	);
}

/** 单行时间：ISO 转当前 locale 的可读格式（formatI18nDateTime 已在 i18n 层统一）。 */
function TimeRow(props: { label: string; value: string }) {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<span className="truncate text-xs text-muted-foreground">{props.label}</span>
			<span className="shrink-0 text-xs tabular-nums text-foreground">{formatI18nDateTime(props.value)}</span>
		</div>
	);
}
