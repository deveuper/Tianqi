import { memo, useEffect, useState } from "react";
import QRCode from "qrcode";
import { RotateCw } from "lucide-react";
import type { AppSettings, WebNetworkAddress, WebServiceStatusInfo } from "../../../../../shared/types";
import { t } from "../../../i18n";
import { desktopApi } from "../../../desktopApi";
import { Button } from "../../ui-shadcn/button";
import { Input } from "../../ui-shadcn/input";
import { Label } from "../../ui-shadcn/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../ui-shadcn/select";
import { SettingsSection } from "./SettingsStorageTab";
import { SettingSwitchRow } from "./SettingRows";
import { isLocalWebHost, isPrivateWebAddress, loopbackHost, webServiceLinks } from "./mobileLink";
import { cn } from "../../../lib/utils";

type WebTabProps = {
	saved: AppSettings;
	draft: AppSettings;
	updateDraft: (patch: Partial<AppSettings>) => void;
	webServiceChanging: boolean;
	onOpenWebService: (url: string) => void;
	onRestartWebService: () => void;
	/** 壳层「取消」递增；本 tab 借此重置端口草稿等局部编辑态 */
	resetKey: number;
};

/**
 * 设置弹框「局域网 Web 服务」tab：原为开发设置内的区块，独立成 tab 便于高频访问。
 * 端口草稿/网卡列表/二维码等局部状态自持，只有进入本 tab 才加载；
 * 服务开关、端口、地址仍写入全局设置草稿，由弹框统一提交。
 */
export const WebTab = memo(function WebTab(props: WebTabProps) {
	const { saved, draft, updateDraft, webServiceChanging } = props;

	// ── Web 服务端口/网卡/二维码（只在本 tab 展示）──
	const [webPortDraft, setWebPortDraft] = useState(String(draft.webServicePort));
	const [webNetworkAddresses, setWebNetworkAddresses] = useState<WebNetworkAddress[]>([]);
	const [webQr, setWebQr] = useState<{ url: string; dataUrl: string } | null>(null);
	const [webNetworkLoading, setWebNetworkLoading] = useState(false);
	const [webStatus, setWebStatus] = useState<WebServiceStatusInfo | null>(null);

	const applyWebPortDraft = () => {
		const port = Number(webPortDraft);
		if (Number.isInteger(port) && port >= 1 && port <= 65535) {
			setWebPortDraft(String(port));
			if (port !== draft.webServicePort) updateDraft({ webServicePort: port });
		} else {
			setWebPortDraft(String(draft.webServicePort));
		}
	};

	// 网络切换或其他窗口重启服务后重新核对网卡与令牌；绝不自动选中某张网卡。
	useEffect(() => {
		setWebStatus(null);
		if (webServiceChanging) return;
		let generation = 0;
		const refresh = async () => {
			const request = ++generation;
			setWebNetworkLoading(true);
			setWebStatus(null);
			const [addresses, status] = await Promise.all([
				desktopApi.app.networkAddresses().catch(() => []),
				saved.webServiceEnabled ? desktopApi.settings.webServiceStatus().catch(() => null) : null,
			]);
			if (request !== generation) return;
			setWebNetworkAddresses(addresses.filter(isPrivateWebAddress));
			setWebStatus(status);
			setWebNetworkLoading(false);
		};
		void refresh();
		window.addEventListener("focus", refresh);
		return () => {
			generation++;
			window.removeEventListener("focus", refresh);
		};
	}, [saved.webServiceEnabled, saved.webServiceHost, saved.webServicePort, webServiceChanging]);

	const { origin, openUrl, qrUrl, canRestart } = webServiceLinks(saved, draft, webPortDraft, webServiceChanging ? null : webStatus, webNetworkAddresses);
	const webQrDataUrl = webQr?.url === qrUrl ? webQr.dataUrl : "";

	// 本地编码；只有与当前有效链接完全匹配的结果才能显示，避免重启后闪现旧码。
	useEffect(() => {
		setWebQr(null);
		if (!qrUrl) return;
		let active = true;
		void QRCode.toDataURL(qrUrl, {
			width: 192,
			margin: 1,
			color: { dark: "#111827", light: "#ffffff" },
		})
			.then((dataUrl) => {
				if (active) setWebQr({ url: qrUrl, dataUrl });
			})
			.catch(() => {
				if (active) setWebQr(null);
			});
		return () => {
			active = false;
		};
	}, [qrUrl]);

	// 壳层「取消」：重置本 tab 局部编辑态（Web 端口草稿）
	useEffect(() => {
		setWebPortDraft(String(draft.webServicePort));
	}, [props.resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

	return (
		<SettingsSection title={t("settings.webLocalService")} description={t("settings.webLocalServiceDesc")}>
			<SettingSwitchRow
				anchor="web-enable-service"
				title={t("settings.enableWebService")}
				description={props.webServiceChanging ? t("settings.webOpening") : t("settings.webOffDesc")}
				checked={draft.webServiceEnabled}
				disabled={props.webServiceChanging}
				onChange={(checked) => updateDraft({ webServiceEnabled: checked })}
			/>
			<div className="mt-2.5 grid gap-2.5">
				<div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-2">
					<div className="min-w-0">
						<Label htmlFor="web-service-host" className="text-xs font-bold text-text-tertiary">{t("settings.webServiceHost")}</Label>
						<Select value={draft.webServiceHost} disabled={webServiceChanging} onValueChange={(host) => updateDraft({ webServiceHost: host })}>
							<SelectTrigger id="web-service-host" className="mt-1 w-full text-sm tabular-nums">
								<SelectValue>{draft.webServiceHost} · {isLocalWebHost(draft.webServiceHost) ? t("settings.webLoopbackOnly") : webNetworkAddresses.find((item) => item.address === draft.webServiceHost)?.interfaceName || t("settings.webNoNetworkAddress")}</SelectValue>
							</SelectTrigger>
							<SelectContent>
								<SelectItem value={loopbackHost}>{loopbackHost} · {t("settings.webLoopbackOnly")}</SelectItem>
								{webNetworkAddresses.map((item) => (
									<SelectItem key={item.address} value={item.address}>
										<span className="font-mono">{item.address}</span>
										<span className="ml-2 text-xs text-muted-foreground">{item.interfaceName} · {t("settings.webLanAddress")}</span>
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<div className="min-w-0">
						<Label className="text-xs font-bold text-text-tertiary">{t("common.port")}</Label>
						<Input
							type="number"
							min={1}
							max={65535}
							value={webPortDraft}
							disabled={props.webServiceChanging}
							className="mt-1 font-mono text-sm tabular-nums"
							onChange={(event) => setWebPortDraft(event.target.value)}
							onBlur={applyWebPortDraft}
							onKeyDown={(event) => {
								if (event.key === "Enter") {
									event.preventDefault();
									applyWebPortDraft();
									event.currentTarget.blur();
								}
							}}
						/>
					</div>
				</div>
				<div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2.5 rounded-lg border border-border-subtle/70 bg-bg-muted/30 px-3 py-2.5">
					<span className={cn("size-2 shrink-0 rounded-full", origin ? "bg-[var(--color-accent)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_12%,transparent)]" : "bg-text-tertiary shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-text-tertiary)_12%,transparent)]")} />
					<div className="min-w-0">
						<strong className="block truncate text-caption font-semibold text-text-primary">{origin || (webServiceChanging ? t("settings.webOpening") : t("settings.webNotRunning"))}</strong>
						<small className="mt-0.5 block text-micro text-text-tertiary">{t("settings.localWebHint")}</small>
					</div>
					<Button variant="secondary" size="sm" disabled={!openUrl} onClick={() => props.onOpenWebService(openUrl)}>
						{t("common.open")}
					</Button>
				</div>
				<div className="flex justify-end">
					<Button variant="outline" size="sm" disabled={!canRestart || webServiceChanging} onClick={props.onRestartWebService}>
						<RotateCw className="mr-1.5 size-3.5" aria-hidden="true" />
						{props.webServiceChanging ? t("settings.webRestarting") : t("settings.webRestartService")}
					</Button>
				</div>
				<div className="grid gap-2 rounded-lg border border-border-subtle/70 bg-bg-muted/20 p-3">
					<div className="flex items-center justify-between gap-2">
						<div className="min-w-0">
							<strong className="block text-caption font-semibold text-text-primary">{t("settings.webQrTitle")}</strong>
							<small className="mt-0.5 block text-micro text-text-tertiary">{t("settings.webQrDesc")}</small>
						</div>
						{webNetworkLoading && <span className="text-micro text-text-tertiary">{t("settings.webNetworkLoading")}</span>}
					</div>
					{!webNetworkLoading && !webNetworkAddresses.length && (
						<p className="text-caption text-text-tertiary">{t("settings.webNoNetworkAddress")}</p>
					)}
					{webQrDataUrl ? (
						<div className="flex flex-wrap items-center gap-3 pt-1">
							<img src={webQrDataUrl} alt={t("settings.webQrAlt")} className="size-44 rounded-md bg-white p-2" />
							<div className="min-w-0 flex-1">
								<small className="mt-1 block text-micro text-text-tertiary">{t("settings.webQrScanHint")}</small>
								<small className="mt-1 block text-micro text-text-tertiary">{t("settings.webQrTokenHint")}</small>
							</div>
						</div>
					) : (
						<p className="text-caption text-text-tertiary">{draft.webServiceEnabled ? t("settings.webQrUnavailable") : t("settings.webQrEnableHint")}</p>
					)}
				</div>
			</div>
		</SettingsSection>
	);
});
