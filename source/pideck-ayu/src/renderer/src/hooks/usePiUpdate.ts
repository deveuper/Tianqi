import { useState, useCallback, useEffect, useRef } from "react";
import { useSetAtom } from "jotai";
import { t } from "../i18n";
import { settingsOpenAtom } from "../atoms";
import type { AppSettings, NpmAvailabilityResult, PiCliUpdateResult, PiInstallExecResult, PiInstallStatus, PiUpdateCheckResult, PiUpdateProgress } from "../../../shared/types";
import type { PiDesktopApi } from "../../../preload";

export interface UsePiUpdateOptions {
	settings: AppSettings;
	setSettings: (settings: AppSettings) => void;
	refreshAppInfo: () => void;
	showToast: (message: string, duration?: number) => void;
	api: PiDesktopApi;
}

export function usePiUpdate(options: UsePiUpdateOptions) {
	const { settings, setSettings, refreshAppInfo, showToast, api } = options;
	const setSettingsOpen = useSetAtom(settingsOpenAtom);

	// ---- Pi 环境状态（内部管理） ----
	const [piStatus, setPiStatus] = useState<PiInstallStatus | null>(null);
	const [piChecking, setPiChecking] = useState(false);
	const probeRequest = useRef(0);
	const sourceRevision = useRef(0);
	const [environmentDialog, setEnvironmentDialog] = useState(false);

	// 恢复上次检测成功的缓存：打开开发设置直接显示（piInstall 来自 settings 持久化），
	// 不重复 spawn 检测；仅当本会话尚未检测过（piStatus 为 null）时生效。
	useEffect(() => {
		if (settings.piInstall && piStatus === null) {
			setPiStatus({
				installed: true,
				command: settings.piInstall.command,
				version: settings.piInstall.version,
				searchedDirs: [],
			});
		}
	}, [settings.piInstall, piStatus]);

	// ---- Pi 更新相关 state ----
	const [piUpdating, setPiUpdating] = useState(false);
	const [piUpdateChecking, setPiUpdateChecking] = useState(false);
	const [piUpdateCheck, setPiUpdateCheck] = useState<PiUpdateCheckResult | null>(null);
	const [piUpdateResult, setPiUpdateResult] = useState<PiCliUpdateResult | null>(null);
	const [piUpdateProgress, setPiUpdateProgress] = useState<PiUpdateProgress | null>(null);
	const [piUpdateLog, setPiUpdateLog] = useState<string[]>([]);
	useEffect(() => api.pi.onUpdateProgress((progress) => {
		setPiUpdateProgress(progress);
		if (progress.message) setPiUpdateLog((lines) => [...lines, progress.message!].slice(-4));
	}), [api]);
	const updateBusy = useRef(false);
	const checkBusy = useRef(false);

	// ---- Pi 代理相关 state ----
	const [piProxyNotice, setPiProxyNotice] = useState("");
	const [piProxyNoticeTone, setPiProxyNoticeTone] = useState<"info" | "success" | "error">("info");
	const [piProxyChecking, setPiProxyChecking] = useState(false);

	// ---- 自定义 Pi 路径相关 state ----
	const [customPiPath, setCustomPiPath] = useState("");
	const [customPathValidating, setCustomPathValidating] = useState(false);
	const [customPathResult, setCustomPathResult] = useState<PiInstallStatus | null>(null);

	// ---- npm 安装相关 state ----
	const [npmAvailable, setNpmAvailable] = useState<boolean | null>(null);
	const [npmVersion, setNpmVersion] = useState<string | undefined>(undefined);
	const [npmChecking, setNpmChecking] = useState(false);
	const [installCommand, setInstallCommand] = useState("npm install -g @earendil-works/pi-coding-agent");
	const [installUseMirror, setInstallUseMirror] = useState(false);
	const [installExecuting, setInstallExecuting] = useState(false);
	const [installResult, setInstallResult] = useState<PiInstallExecResult | null>(null);
	const [installCompleted, setInstallCompleted] = useState(false);

	// ---- Pi 检测函数 ----
	const checkPiInstall = useCallback(
		async (source: "startup" | "manual" = "manual") => {
			const request = ++probeRequest.current;
			setSettingsOpen(false);
			setPiChecking(true);
			setEnvironmentDialog(true);
			try {
				// manual = 用户点「检测环境」，忽略 WSL 探测缓存重新扫描；startup 沿用启动预热结果
				const next = await api.pi.check(source === "manual", source);
				if (request !== probeRequest.current) return;
				if (next.superseded) {
					setEnvironmentDialog(false);
					return;
				}
				const saved = await api.settings.get();
				if (request !== probeRequest.current) return;
				setPiStatus(next);
				setSettings(saved);
				if (next.installed) window.setTimeout(() => setEnvironmentDialog(false), 3000);
			} finally {
				if (request === probeRequest.current) setPiChecking(false);
			}
		},
		[api, setPiStatus, setPiChecking, setSettings, setSettingsOpen, setEnvironmentDialog],
	);

	const checkPiInstallInline = useCallback(
		async (notify = true) => {
			const request = ++probeRequest.current;
			setPiChecking(true);
			setCustomPathResult(null);
			try {
				// 设置页的显式重检：强制重探 WSL，否则刚装完 pi 的用户要等负缓存过期
				const next = await api.pi.check(true, "inline");
				if (next.superseded || request !== probeRequest.current) return;
				const saved = await api.settings.get();
				if (request !== probeRequest.current) return;
				setPiStatus(next);
				setSettings(saved);
				if (next.installed) {
					if (notify)
						showToast(
							t("app.piCheckPassed", {
								value: next.command ?? next.version ?? "pi",
							}),
						);
				} else {
					setSettingsOpen(false);
					setEnvironmentDialog(true);
				}
			} finally {
				if (request === probeRequest.current) setPiChecking(false);
			}
		},
		[api, setPiStatus, setPiChecking, setSettings, setSettingsOpen, setEnvironmentDialog],
	);

	// 切换来源后重新探测，不继承上一环境的 CLI 状态或更新提示。
	const refreshPiSource = useCallback(async () => {
		const request = ++probeRequest.current;
		sourceRevision.current++;
		setCustomPathResult(null);
		setPiStatus(null);
		setPiUpdateCheck(null);
		setPiUpdateResult(null);
		setPiChecking(true);
		try {
			const status = await api.pi.check(true);
			if (!status.superseded && request === probeRequest.current) {
				setPiStatus(status);
				if (status.installed) setEnvironmentDialog(false);
			}
		} finally {
			if (request === probeRequest.current) setPiChecking(false);
		}
	}, [api]);

	// ---- 自定义 Pi 路径 ----
	const validateCustomPiPath = useCallback(
		async (options: { closeDialogOnSuccess?: boolean } = {}) => {
			const path = customPiPath.trim();
			if (!path) return;
			setCustomPathValidating(true);
			setCustomPathResult(null);
			const request = probeRequest.current;
			try {
				const result = await api.pi.checkCustom(path);
				if (result.superseded || (!result.installed && request !== probeRequest.current)) return;
				setCustomPathResult(result);
				if (result.installed) {
					const updated = await api.settings.get();
					if (updated.customPiPath !== result.command) return;
					probeRequest.current++;
					sourceRevision.current++;
					setPiChecking(false);
					setPiUpdateCheck(null);
					setPiUpdateResult(null);
					setSettings(updated);
					setCustomPiPath(updated.customPiPath ?? result.command ?? path);
					setPiStatus(result);
					showToast(
						t("app.piPathSaved", {
							path: result.command ?? updated.customPiPath ?? path,
						}),
					);
					if (options.closeDialogOnSuccess) {
						window.setTimeout(() => setEnvironmentDialog(false), 3000);
					}
				} else {
					showToast(
						t("app.piPathValidateFailed", {
							error: result.error ?? t("environment.unableToRun"),
						}),
					);
				}
			} finally {
				setCustomPathValidating(false);
			}
		},
		[customPiPath, api, setPiStatus, setSettings, setEnvironmentDialog],
	);

	const clearCustomPiPath = useCallback(async () => {
		const updated = await api.settings.update({ customPiPath: "" });
		setSettings(updated);
		setCustomPiPath("");
		setCustomPathResult(null);
		showToast(t("app.piPathCleared"));
		// 路径已变：清掉 WSL 探测缓存重新解析
		await refreshPiSource();
	}, [api, refreshPiSource, setSettings]);

	// ---- npm ----
	const checkNpm = useCallback(async () => {
		setNpmChecking(true);
		try {
			const result = await api.pi.checkNpm();
			setNpmAvailable(result.available);
			setNpmVersion(result.version);
		} finally {
			setNpmChecking(false);
		}
	}, [api]);

	const execInstallCommand = useCallback(async () => {
		const cmd = installCommand.trim();
		if (!cmd) return;
		setInstallExecuting(true);
		setInstallResult(null);
		setInstallCompleted(false);
		try {
			const result = await api.pi.execInstall(cmd);
			setInstallResult(result);
			if (result.success && result.exitCode === 0) {
				setInstallCompleted(true);
			}
		} finally {
			setInstallExecuting(false);
		}
	}, [installCommand, api]);

	// ---- Pi CLI 更新 ----
	// 启动不再自动检查 pi 更新（toast 打扰启动流程）；仅设置页手动检查。
	const checkPiCliUpdate = useCallback(async () => {
		if (checkBusy.current || updateBusy.current) return;
		const source = sourceRevision.current;
		checkBusy.current = true;
		setPiUpdateChecking(true);
		try {
			const result = await api.pi.checkUpdate();
			if (source !== sourceRevision.current) return;
			setPiUpdateCheck(result);
			showToast(result.error ? t("settings.piUpdateFailed", { error: result.error }) : result.hasUpdate ? t("settings.piUpdateAvailable") : t("settings.piUpdateChecked"));
		} catch (error) {
			if (source !== sourceRevision.current) return;
			const message = error instanceof Error ? error.message : String(error);
			setPiUpdateCheck({ hasUpdate: false, error: message });
			showToast(t("settings.piUpdateFailed", { error: message }));
		} finally {
			checkBusy.current = false;
			setPiUpdateChecking(false);
		}
	}, [api, showToast]);

	const updatePiCli = useCallback(async () => {
		if (updateBusy.current || checkBusy.current) return;
		const source = sourceRevision.current;
		updateBusy.current = true;
		setPiUpdating(true);
		setPiUpdateResult(null);
		setPiUpdateProgress({ phase: "checking" });
		setPiUpdateLog([]);
		let notice: string;
		try {
			const result = await api.pi.update();
			if (source === sourceRevision.current) setPiUpdateResult(result);
			setPiUpdateProgress({ phase: result.failed ? "error" : "done" });
			if (result.updated) refreshAppInfo();
			notice = result.updated ? t("settings.piUpdateDone") : t("settings.piUpdateChecked");
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (source === sourceRevision.current) setPiUpdateResult({ command: "Pi", updated: false, output: message, failed: true });
			setPiUpdateProgress({ phase: "error" });
			notice = t("settings.piUpdateFailedBrief");
		}
		// Installation and later status refresh are separate outcomes. Recheck even
		// after failure so stale version notices cannot hide an unchanged runtime.
		try {
			if (source !== sourceRevision.current) return;
			await checkPiInstallInline(false);
			if (source !== sourceRevision.current) return;
			const check = await api.pi.checkUpdate();
			if (source === sourceRevision.current) setPiUpdateCheck(check);
		} catch (error) {
			if (source === sourceRevision.current) setPiUpdateCheck({ hasUpdate: false, error: error instanceof Error ? error.message : String(error) });
		} finally {
			if (source === sourceRevision.current) showToast(notice);
			updateBusy.current = false;
			setPiUpdating(false);
		}
	}, [api, checkPiInstallInline, refreshAppInfo, showToast]);

	// ---- Pi 代理测试 ----
	const testPiProxy = useCallback(async () => {
		setPiProxyChecking(true);
		setPiProxyNoticeTone("info");
		setPiProxyNotice(t("app.proxyChecking"));
		try {
			const result = await api.settings.testPiProxy();
			setPiProxyNoticeTone(result.success ? "success" : "error");
			setPiProxyNotice(
				result.success
					? t("app.proxyAvailable", {
							message: result.message ?? t("app.proxyDefaultOk"),
							elapsed: result.elapsedMs,
						})
					: t("app.proxyCheckFailed", {
							error: result.error ?? t("app.proxyUnknownError"),
						}),
			);
		} catch (error) {
			setPiProxyNoticeTone("error");
			setPiProxyNotice(
				t("app.proxyCheckFailed", {
					error: error instanceof Error ? error.message : String(error),
				}),
			);
		} finally {
			setPiProxyChecking(false);
		}
	}, [api]);

	return {
		// exposed state
		piStatus,
		refreshPiSource,
		piChecking,
		environmentDialog,
		setEnvironmentDialog,
		piUpdating,
		piUpdateChecking,
		piUpdateCheck,
		piUpdateResult,
		piUpdateProgress,
		piUpdateLog,
		piProxyNotice,
		piProxyNoticeTone,
		piProxyChecking,
		customPiPath,
		customPathValidating,
		customPathResult,
		installCommand,
		installUseMirror,
		installExecuting,
		installCompleted,
		installResult,
		npmChecking,
		npmAvailable,
		npmVersion,
		// setters
		setCustomPiPath,
		setCustomPathValidating,
		setCustomPathResult,
		setInstallCommand,
		setInstallUseMirror,
		setInstallExecuting,
		setInstallResult,
		setInstallCompleted,
		setNpmAvailable,
		setNpmVersion,
		setNpmChecking,
		setPiProxyNotice,
		setPiProxyNoticeTone,
		setPiProxyChecking,
		setPiUpdating,
		setPiUpdateChecking,
		setPiUpdateCheck,
		setPiUpdateResult,
		// functions
		checkPiInstall,
		checkPiInstallInline,
		validateCustomPiPath,
		clearCustomPiPath,
		checkNpm,
		execInstallCommand,
		checkPiCliUpdate,
		updatePiCli,
		testPiProxy,
	};
}

export type PiUpdateController = ReturnType<typeof usePiUpdate>;
