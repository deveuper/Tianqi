/**
 * 单供应商 pi ↔ DSH 一键互迁按钮。
 *
 * 先预览当前行，确认后保存；目标已有同名供应商时明确提示覆盖。
 * 密钥是否带过去由主进程结果 copiedKey 告知，页面不回显明文。
 *
 * 覆盖确认走应用内的 ConfirmDialog 而不是 window.confirm：后者在 Electron 里是
 * 系统原生弹框，字体、配色、暗色主题都跟应用脱节（Web 端则是浏览器原生框），
 * 而且它会同步阻塞渲染进程。代价是流程要从「一句 if」拆成
 * 「预检 → 弹框 → 执行」三步——确认是异步的，没法再写在同一个函数体里。
 */
import { useState } from "react";
import { ArrowLeftRight, LoaderCircle } from "lucide-react";
import { t } from "../i18n";
import { desktopApi } from "../desktopApi";
import { showNotice } from "../utils/notice";
import { Button } from "../components/ui-shadcn/button";
import { ConfirmDialog } from "../components/ui-shadcn/ConfirmDialog";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "../components/ui-shadcn/dropdown-menu";
import type { MigratableProviderRow, ProviderMigrationDirection, ProviderMigrationProfile } from "../../../shared/types/providerMigration";

export function ProviderMigrationButton(props: {
	direction: ProviderMigrationDirection;
	provider: string;
	/** 迁完后刷新本页（pi 模型表 / DSH settings.describe）。 */
	onMigrated?: () => void;
	className?: string;
}) {
	const [busy, setBusy] = useState(false);
	const [pending, setPending] = useState<(MigratableProviderRow & { profile: ProviderMigrationProfile; sourcePath?: string }) | null>(null);
	const label = props.direction === "pi-to-dsh" ? t("config.migrate.toDsh") : t("config.migrate.toPi");

	/** 真正执行迁移（预检与覆盖确认都已完成） */
	const applyMigration = async (provider: string, profile: ProviderMigrationProfile) => {
		setBusy(true);
		try {
			const result = await desktopApi.config.applyProviderMigration(props.direction, provider, profile);
			if (!result.ok) {
				showNotice(result.error || t("config.migrate.failed"), 5000);
				return;
			}
			showNotice(result.copiedKey ? t("config.migrate.okWithKey", { name: provider }) : t("config.migrate.okNoKey", { name: provider }), 4000);
			// 对端配置页可能已挂载但未重拉；广播后 DSH/Pi 模型页各自刷新。
			window.dispatchEvent(new CustomEvent("pideck:provider-migrated", { detail: { direction: props.direction, provider } }));
			props.onMigrated?.();
		} catch (error) {
			showNotice(error instanceof Error ? error.message : t("config.migrate.failed"), 5000);
		} finally {
			setBusy(false);
		}
	};

	const run = async (profile: ProviderMigrationProfile = "desktop") => {
		if (busy || pending || !props.provider.trim()) return;
		setBusy(true);
		try {
			const preview = await desktopApi.config.previewProviderMigration(props.direction, profile);
			const row = preview.providers.find((item) => item.name === props.provider);
			if (!row) throw new Error(t("config.migrate.failed"));
			setPending({ ...row, profile: preview.profile ?? profile, sourcePath: preview.sourcePath });
		} catch (error) {
			showNotice(error instanceof Error ? error.message : t("config.migrate.failed"), 5000);
		} finally {
			setBusy(false);
		}
	};

	const button = (
		<Button
			type="button"
			variant="ghost"
			size="icon-sm"
			className={props.className ?? "size-7"}
			disabled={busy || Boolean(pending)}
			title={label}
			aria-label={label}
			onClick={(event) => {
				event.stopPropagation();
				if (props.direction === "pi-to-dsh") void run();
			}}
		>
			{busy ? <LoaderCircle className="size-3.5 animate-pideck-spin" aria-hidden="true" /> : <ArrowLeftRight className="size-3.5" aria-hidden="true" />}
		</Button>
	);
	return (
		<>
			{props.direction === "dsh-to-pi" ? (
				<DropdownMenu>
					<DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
					<DropdownMenuContent>
						<DropdownMenuItem onSelect={() => void run("desktop")}>{t("config.migrate.fromDesktop")}</DropdownMenuItem>
						<DropdownMenuItem onSelect={() => void run("web")}>{t("config.migrate.fromWeb")}</DropdownMenuItem>
					</DropdownMenuContent>
				</DropdownMenu>
			) : (
				button
			)}
			{pending ? (
				<ConfirmDialog
					danger={pending.targetExists}
					title={t(pending.targetExists ? "config.migrate.overwriteTitle" : "config.migrate.confirmTitle")}
					message={`${t("config.migrate.preview", { name: pending.name, target: props.direction === "pi-to-dsh" ? "DSH" : "Pi", baseUrl: pending.baseUrl ?? t("config.providerModelUnknown"), count: pending.modelCount, keyState: t(pending.hasKey ? "config.migrate.keyFound" : "config.migrate.keyMissing") })}${pending.sourcePath ? ` ${t("config.migrate.sourceFile", { path: pending.sourcePath })}` : ""}${pending.targetExists ? ` ${t("config.migrate.overwriteConfirm", { name: pending.name })}` : ""}`}
					confirmLabel={t(pending.targetExists ? "config.migrate.overwriteAction" : "common.save")}
					onCancel={() => setPending(null)}
					onConfirm={() => {
						setPending(null);
						void applyMigration(pending.name, pending.profile);
					}}
				/>
			) : null}
		</>
	);
}
