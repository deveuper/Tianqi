import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path";
import { homedir } from "node:os";
import { trashPath } from "../fs/trash";
import { getAppLogger } from "../logging/sharedLogger";
import type { AppSettings, DisabledExtensionEntry, PiCliUpdateResult, PiExtensionListResult, PiExtensionSummary, PiUpdateCheckResult } from "../../shared/types";
import type { PiLocator } from "../pi/PiLocator";
import { toWslLinuxPath, toWindowsHostPath, type WslEnvironment } from "../wsl/WslPaths";
import type { MainProcessTranslationKey } from "../../shared/i18n/mainProcessCopy";
import { BUILT_IN_EXTENSIONS, isBuiltInExtensionName, readEffectiveBuiltInExtensionsVersion, resolveBuiltInExtensionPath, type BuiltInExtensionPathRoots } from "./builtInExtensions";
import { MIN_PI_MINOR_VERSION_FOR_EXTENSION_WHITELIST, parsePiMinorVersion } from "./extensionVersionGate";
// 版本比较与应用更新检查共用同一实现（含预发布语义：beta < 同号正式版）。
import { compareVersions } from "../utils/versionCompare";
import { discoverExtensionEntries } from "./extensionDiscovery";
import { nativeResourceEnabled, readConfiguredNpmCommand, readSettingsObject, updateNativeResourceSettings } from "../resourceWhitelist";
import { getPiAgentDir, isManagedDistribution, resolveManagedPiRuntime } from "../localProfile";
import { updateManagedPi } from "../pi/managedPiUpdate";
import { getAppSnapshotRelease, isAppSnapshotSource, resolveOptionalExtensionInstallSource } from "./optionalExtensionPackage";
import { APP_SNAPSHOT_INSTALL_SOURCE, APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE } from "../../shared/computerCapabilities";
import { matchesExtensionPackage } from "../../shared/extensionPackageIdentity";
import { computerPluginFileError } from "./computerPluginFiles";
import { patchInstalledComputerUse } from "./computerUseRuntimePatch";
import { currentGitExecutable } from "../git/gitExecutable";
import { gitPackageTrackingRef, githubPackageSource, npmTrackingSpec } from "./packageUpdateSource";
import { OFFICIAL_NPM_REGISTRY, pluginRegistryEnv, pluginRegistryUrl, type PluginRegistryUrl } from "./pluginRegistry";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const VERSION_CACHE_MS = 5 * 60_000;

export { BUILT_IN_EXTENSIONS } from "./builtInExtensions";

/**
 * pi list 对「过滤式安装」包的 source 后缀：settings.json 里 packages 条目为对象形式
 * （选择性加载指定资源）时，pi 在 list 输出中追加此标记。解析时剥离该后缀，
 * 过滤状态存进 PiExtensionSummary.filtered，避免污染卸载/更新等以 source 为参数的命令。
 */
export const FILTERED_SUFFIX = " (filtered)";

type SettingsProvider = () => AppSettings;
type ExtensionCopy = (key: MainProcessTranslationKey, params?: Record<string, string | number>) => string;

/**
 * 通过 pi CLI 管理已安装扩展，避免桌面端直接改写 pi settings 导致和 CLI 行为不一致。
 * 自动检测 pi 版本，条件性添加 --no-approve（仅 pi >= 0.79.0 支持），
 * 兼容老版本避免 unknown option 错误。
 */
export class ExtensionManager {
	private wslEnvironment: WslEnvironment | null = null;
	/** 扩展列表缓存：避免每次打开配置页都重新跑 pi list + npm view。 */
	private listCache: PiExtensionListResult | null = null;
	private listRegistry?: PluginRegistryUrl;
	private listVersionsExpireAt = 0;
	/** 进行中的列表请求，用于启动预热与并发去重。 */
	private listInflight: Promise<PiExtensionListResult> | null = null;
	/** 进行中请求是否为强制刷新（含版本信息）。 */
	private listInflightForce = false;
	/**
	 * 列表缓存代数：安装/卸载/开关后递增。
	 * 用于丢弃失效前已发出的 in-flight 结果，避免旧列表写回缓存导致 UI 不刷新。
	 */
	private listCacheGeneration = 0;
	/**
	 * 每次实际扫描递增。强制刷新可绕过轻量扫描；旧的轻量结果随后返回时，
	 * 不能覆盖已经拿到版本信息的强制刷新缓存。
	 */
	private listRequestSequence = 0;

	constructor(
		private readonly locator: PiLocator,
		private readonly getSettings: SettingsProvider,
		/** 获取 PiDeck 桌面设置（含 removedBuiltInExtensions） */
		private readonly getPiDeckSettings: () => AppSettings = getSettings,
		/** 保存 PiDeck 桌面设置的部分更新 */
		private readonly patchPiDeckSettings: (patch: Partial<AppSettings>) => Promise<AppSettings> = async () => getSettings(),
		private readonly translate: ExtensionCopy = () => "Extension operation failed.",
		/** 内置扩展磁盘根：提供后可为内置扩展补齐真实路径，使「打开目录」可用。 */
		private readonly builtInRoots: BuiltInExtensionPathRoots | undefined = undefined,
	) {}

	/** 将扩展文件边界切换到统一解析出的 WSL HOME；null 恢复 Windows home。 */
	configureWsl(environment: WslEnvironment | null) {
		this.wslEnvironment = environment;
		// 切换 WSL/本地 home 后旧缓存失效。
		this.invalidateListCache();
	}

	private get homeDir(): string {
		return this.wslEnvironment?.windowsHome ?? homedir();
	}

	private get agentDir(): string {
		return this.wslEnvironment ? join(this.homeDir, ".pi", "agent") : getPiAgentDir();
	}

	/** 缓存的 pi 版本号，用于条件性传递 --no-approve。 */
	private piVersion: string | null = null;
	private piVersionPromise: Promise<string | null> | null = null;

	/**
	 * 安装/卸载/开关后主动清缓存。
	 * 同时递增 generation 并断开 inflight 复用，避免旧请求完成后把已删除/已变更的列表写回。
	 */
	invalidateListCache() {
		this.listCache = null;
		this.listVersionsExpireAt = 0;
		this.listCacheGeneration += 1;
		// 允许下一次 list() 立刻发起新请求，而不是复用失效前的 inflight。
		this.listInflight = null;
		this.listInflightForce = false;
	}

	/**
	 * 列出扩展。
	 * - forceRefresh=false：优先返回内存缓存；无缓存时做一次轻量扫描（跳过 npm view）。
	 * - forceRefresh=true：需要版本信息。后台短时复用，手动刷新额外传 refreshRemote=true。
	 */
	async list(forceRefresh = false, refreshRemote = false): Promise<PiExtensionListResult> {
		const registry = pluginRegistryUrl(this.getSettings().pluginRegistry);
		if (this.listRegistry !== registry || (forceRefresh && refreshRemote && !this.listInflightForce)) {
			this.invalidateListCache();
			this.listRegistry = registry;
		}
		if (this.listCache && (!forceRefresh || Date.now() < this.listVersionsExpireAt)) {
			return this.listCache;
		}
		// 已有同级或更强请求在飞时复用，避免并发打爆 pi/npm。
		if (this.listInflight && (!forceRefresh || this.listInflightForce)) {
			return this.listInflight;
		}

		// 捕获当前代数：若请求返回前发生 install/uninstall/toggle，丢弃结果并改走最新 list。
		const generation = this.listCacheGeneration;
		const requestSequence = ++this.listRequestSequence;
		this.listInflightForce = forceRefresh;
		const request = this.loadList(forceRefresh, registry)
			.then((result) => {
				if (generation !== this.listCacheGeneration || requestSequence !== this.listRequestSequence || registry !== pluginRegistryUrl(this.getSettings().pluginRegistry)) {
					// 失效前或被更强刷新取代的调用方也必须拿到最新列表，
					// 否则慢到的轻量扫描会覆盖已包含版本信息的强制刷新缓存。
					return this.list(forceRefresh);
				}
				this.listCache = result;
				this.listVersionsExpireAt = forceRefresh ? Date.now() + VERSION_CACHE_MS : 0;
				return result;
			})
			.finally(() => {
				// 仅清理自己：失效后新发起的请求可能已经接管 listInflight。
				if (this.listInflight === request) {
					this.listInflight = null;
					this.listInflightForce = false;
				}
			});
		this.listInflight = request;
		return request;
	}

	private async loadList(includeVersionInfo: boolean, registry: PluginRegistryUrl): Promise<PiExtensionListResult> {
		const raw = await this.runPi(["list"], 20_000);
		const parsed = this.parseListOutput(raw);
		await Promise.all(
			parsed.map(async (extension) => {
				if (!extension.path) return;
				try {
					const directory = this.wslEnvironment ? toWindowsHostPath(extension.path, this.wslEnvironment) : extension.path;
					const metadata: unknown = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
					if (!metadata || typeof metadata !== "object") return;
					if ("name" in metadata && typeof metadata.name === "string") extension.packageName = metadata.name;
					if ("version" in metadata && typeof metadata.version === "string") extension.currentVersion = metadata.version;
					if (extension.packageName) extension.loadError = computerPluginFileError(extension.packageName, directory, metadata, this.agentDir, process.platform === "win32" && !this.wslEnvironment);
				} catch {
					// Missing metadata must not conceal an otherwise valid CLI package entry.
					if ([APP_SNAPSHOT_PACKAGE, COMMUNITY_COMPUTER_PACKAGE].some((name) => matchesExtensionPackage(extension, name))) extension.loadError = "package-missing";
				}
			}),
		);
		// 同一轮扫描可跨作用域复用远端查询，已安装版本仍按各自路径读取。
		const versions = new Map<string, Promise<string>>();
		const latest = (spec: string) => {
			const pending = versions.get(spec);
			if (pending) return pending;
			const request = this.npmViewVersion(spec, registry);
			versions.set(spec, request);
			return request;
		};
		const piInstalled = [];
		for (let offset = 0; offset < parsed.length; offset += 4) {
			const batch = parsed.slice(offset, offset + 4);
			piInstalled.push(...(includeVersionInfo ? await Promise.all(batch.map((extension) => this.enrichExtensionVersion(extension, latest))) : batch));
		}

		// 扫描本地自动发现的扩展（~/.pi/agent/extensions/ 下的 .ts/.js 文件、
		// index.ts/index.js 目录和 pi.extensions manifest），pi list 只列出通过
		// pi install 安装的包，不包含本地文件扩展。
		const localExtensions = await this.scanLocalExtensions();

		// 合并，已通过 pi 安装的优先保留原条目
		const installedPaths = new Set(piInstalled.map((ext) => ext.path));
		const merged = [...piInstalled];
		for (const local of localExtensions) {
			if (!local.path || !installedPaths.has(local.path)) {
				merged.push(local);
			}
		}

		// 补充：将已禁用/文件缺失的内置扩展也纳入列表，确保用户可在 UI 中重新启用。
		const existingSources = new Set(merged.map((ext) => ext.source));
		for (const builtIn of BUILT_IN_EXTENSIONS) {
			if (!existingSources.has(builtIn)) {
				// 内置扩展经 -e 从应用资源目录注入；提供 builtInRoots 时补真实磁盘路径，
				// 让「打开目录」按钮可用（否则 path 为 undefined，UI 无法定位）。
				merged.push({
					id: `local:${builtIn}`,
					source: builtIn,
					path: this.builtInRoots ? resolveBuiltInExtensionPath(builtIn, this.builtInRoots) : undefined,
					scope: "user",
					builtIn: true,
				});
			}
		}

		// 通过 PiDeck 桌面设置标记启用状态（与 pi disabledExtensions 分离）。
		// 必须在冲突检测前初始化：后续逻辑会写回 removedBuiltInExtensions 并删磁盘文件。
		const removedBuiltIn = new Set(this.getPiDeckSettings().removedBuiltInExtensions ?? []);
		// 用户禁用的非内置扩展：按 scope+source 匹配（同名可在 user/project 两级独立开关）。
		const disabledExtKeys = new Set((this.getPiDeckSettings().disabledExtensions ?? []).map((entry) => `${entry.scope}:${entry.source}`));
		// 内置扩展版本：包级版本号（extensions-manifest.json，不跟 PiDeck 应用版本走），
		// 覆盖层（热更新）优先。逐行写入而非只在补齐分支赋值——内置条目可能来自
		// pi list、本地目录扫描、兜底补齐三条路径，版本只认「当前生效的那一份」。
		const builtInVersion = this.builtInRoots ? readEffectiveBuiltInExtensionsVersion(this.builtInRoots) : null;
		for (const ext of merged) {
			if (ext.builtIn) {
				ext.enabled = !removedBuiltIn.has(ext.source);
				if (builtInVersion) ext.currentVersion = builtInVersion;
			} else {
				const local = localExtensions.find((entry) => entry.path === ext.path && entry.scope === ext.scope);
				ext.enabled = !disabledExtKeys.has(`${ext.scope}:${ext.source}`) && local?.enabled !== false;
			}
		}

		// 仅检测 todo / plan / ask 固定冲突：三方包名含对应关键词时自动禁用内置版。
		// nul-redirect-fix 等其它内置扩展暂不参与冲突检测，避免 mode 等通用词误伤。
		// 注意：此处不走 disableBuiltIn（会 invalidateListCache），避免 list 请求中途 generation
		// 变化导致结果被丢弃后反复重入。
		const conflicts: { builtIn: string; thirdParty: string }[] = [];
		let removedChanged = false;
		for (const [builtInName, keyword] of BUILT_IN_CONFLICT_KEYWORDS) {
			if (removedBuiltIn.has(builtInName)) continue; // 已移除的不重复检测
			const conflicting = merged.find((ext) => !ext.builtIn && ext.enabled !== false && extensionNameMatches(ext.source, keyword));
			if (conflicting) {
				removedBuiltIn.add(builtInName);
				removedChanged = true;
				// 内置扩展已改走 -e；仍清理用户目录历史部署副本，避免与三方包双加载冲突。
				await this.removeBuiltInFile(builtInName).catch(() => undefined);
				conflicts.push({
					builtIn: builtInName,
					thirdParty: conflicting.source,
				});
				// 同步更新 enabled 状态
				for (const ext of merged) {
					if (ext.builtIn && ext.source === builtInName) {
						ext.enabled = false;
					}
				}
			}
		}
		if (removedChanged) {
			await this.saveRemovedBuiltIn([...removedBuiltIn]);
		}

		// 已标记移除但磁盘仍有残留时主动清掉，修复「UI 已禁用但仍冲突」的历史状态。
		for (const builtInName of removedBuiltIn) {
			if (!isBuiltInExtensionName(builtInName)) continue;
			await this.removeBuiltInFile(builtInName).catch(() => undefined);
		}

		return { extensions: merged, raw, conflicts: conflicts.length > 0 ? conflicts : undefined };
	}

	/**
	 * 扫描 ~/.pi/agent/extensions/ 目录，发现未被 pi list 列出的本地扩展。
	 * 发现规则与 pi 0.85 runtime resolver 共用：直接 .ts/.js、目录 index.ts/index.js，
	 * 以及 package.json 的 pi.extensions 声明；同一目录声明多个入口仍只显示一行。
	 */
	private async scanLocalExtensions(): Promise<PiExtensionSummary[]> {
		const extensionsDir = join(this.agentDir, "extensions");
		const roots = new Map<string, string>();
		const nativeEntries = new Map<string, string[]>();
		for (const entryPath of discoverExtensionEntries(extensionsDir)) {
			const relativePath = relative(extensionsDir, entryPath);
			const firstSegment = relativePath.split(sep)[0];
			// Manifest entries must resolve back to one direct child. Besides matching the
			// managed resource model, this prevents a malformed manifest from exposing a
			// parent path as the row's uninstall/open-location target.
			if (!firstSegment || firstSegment === "." || firstSegment === "..") continue;
			roots.set(firstSegment, join(extensionsDir, firstSegment));
			nativeEntries.set(firstSegment, [...(nativeEntries.get(firstSegment) ?? []), entryPath]);
		}
		const nativeSettings = readSettingsObject(join(this.agentDir, "settings.json"));

		return [...roots.entries()].map(([source, path]) => ({
			id: `local:${source}`,
			source,
			path,
			scope: "user",
			builtIn: isBuiltInExtensionName(source),
			enabled: (nativeEntries.get(source) ?? []).some((entry) => nativeResourceEnabled(entry, this.agentDir, nativeSettings.extensions)),
		}));
	}

	/**
	 * 判断是否为本地文件扩展（~/.pi/agent/extensions 下自动发现的 .ts/目录）。
	 * pi list 的包源都带 npm:/file:/github: 等协议前缀；裸文件名只能走文件系统删除。
	 */
	private isLocalFileExtension(source: string): boolean {
		return !/^(?:npm|file|github|git|https?):/i.test(source) && !isAbsolute(source);
	}

	/**
	 * 删除本地扩展文件/目录。
	 * 只允许删除 extensions 目录下的单层 basename，防止路径穿越。
	 */
	private async removeLocalExtension(source: string): Promise<void> {
		const extensionsDir = join(this.agentDir, "extensions");
		const trimmed = source.trim();
		const name = basename(trimmed);
		// source 必须等于 basename（如 orca-agent-status.ts），拒绝 ../ 或绝对路径穿越。
		if (!name || name !== trimmed || name === "." || name === "..") {
			throw new Error(this.translate("mainExtension.invalidPath"));
		}
		const targetPath = join(extensionsDir, name);
		// 本地扩展是用户安装的代码：删除走系统回收站（可恢复）；回收站不可用时抛错，拒绝硬删。
		await trashPath(targetPath, { source: "extension:uninstall" });
	}

	/**
	 * 卸载后清理禁用记录：1) 旧路径遗留的 pi settings.json disabledExtensions（兼容手动写入/旧版，
	 * 按 source 匹配）；2) PiDeck settings 的 scoped 条目——只清与本次卸载相同作用域的条目，
	 * 避免「卸载项目版但保留用户版禁用状态」被误清。
	 */
	private async clearDisabledEntry(source: string, scope: PiExtensionSummary["scope"] = "user"): Promise<void> {
		try {
			const settingsPath = join(this.agentDir, "settings.json");
			const raw = await readFile(settingsPath, "utf8");
			const settings = JSON.parse(raw) as { disabledExtensions?: string[] };
			const disabled = settings.disabledExtensions ?? [];
			if (disabled.includes(source)) {
				settings.disabledExtensions = disabled.filter((item) => item !== source);
				await writeFile(settingsPath, JSON.stringify(settings, null, 2), "utf8");
			}
		} catch {
			// settings 不存在或解析失败时忽略；卸载主流程已成功
		}
		try {
			const current = this.getPiDeckSettings().disabledExtensions ?? [];
			const next = current.filter((entry) => !(entry.scope === scope && entry.source === source));
			if (next.length !== current.length) {
				await this.patchPiDeckSettings({ disabledExtensions: next });
			}
		} catch {
			// PiDeck 设置写入失败不阻塞卸载主流程
		}
	}

	/**
	 * 删除用户扩展目录中的内置扩展文件。
	 * 只允许真实内置名单中的单层 basename，防止误删用户同前缀插件或路径穿越。
	 * force: 文件本就不存在时静默成功（幂等，适合启动残留清理）。
	 */
	async removeBuiltInFile(source: string): Promise<void> {
		const extensionsDir = join(this.agentDir, "extensions");
		const trimmed = source.trim();
		const name = basename(trimmed);
		if (!isBuiltInExtensionName(trimmed)) {
			throw new Error("非法内置扩展路径");
		}
		await rm(join(extensionsDir, name), { force: true });
		// 启动残留清理的硬删仅限真实内置名单，记日志便于审计。
		getAppLogger()?.info("extension", "Built-in extension file removed", { name, path: join(extensionsDir, name) });
	}

	private async saveRemovedBuiltIn(removedList: string[]): Promise<void> {
		await this.patchPiDeckSettings({ removedBuiltInExtensions: removedList });
	}

	/**
	 * 禁用内置扩展：记入 removedBuiltInExtensions（RPC 启动时跳过 -e），
	 * 并清理用户扩展目录中可能残留的历史部署副本。
	 */
	async disableBuiltIn(source: string): Promise<void> {
		const normalized = source.trim();
		if (!isBuiltInExtensionName(normalized)) {
			throw new Error("只能操作内置扩展");
		}
		const current = this.getPiDeckSettings().removedBuiltInExtensions ?? [];
		if (!current.includes(normalized)) {
			await this.saveRemovedBuiltIn([...current, normalized]);
		}
		// 幂等清理旧部署；新路径不再依赖用户目录文件。
		await this.removeBuiltInFile(normalized).catch(() => undefined);
		this.invalidateListCache();
	}

	async removeBuiltIn(source: string): Promise<void> {
		const normalized = source.trim();
		if (!isBuiltInExtensionName(normalized)) {
			throw new Error("只能操作内置扩展");
		}
		await this.disableBuiltIn(normalized);
	}

	/**
	 * 恢复内置扩展：仅从 removedBuiltInExtensions 移除标记。
	 * 下次 Agent 启动会重新通过 -e 从 app resources 加载，无需再写用户扩展目录。
	 */
	async restoreBuiltIn(source: string): Promise<void> {
		const normalized = source.trim();
		if (!isBuiltInExtensionName(normalized)) throw new Error("只能操作内置扩展");
		const current = this.getPiDeckSettings().removedBuiltInExtensions ?? [];
		const next = current.filter((s) => s !== normalized);
		if (next.length === current.length) return;
		await this.saveRemovedBuiltIn(next);
		// 若用户目录仍有旧副本，一并删掉，避免与 -e 双加载。
		await this.removeBuiltInFile(normalized).catch(() => undefined);
		this.invalidateListCache();
	}

	async uninstall(source: string, scope: PiExtensionSummary["scope"] = "user"): Promise<void> {
		const normalized = source.trim();
		if (!normalized) throw new Error(this.translate("mainExtension.sourceRequired"));
		// 阻止卸载 PiDeck 内置扩展（如 pi-deck-file-capture）
		if (isBuiltInExtensionName(normalized)) {
			throw new Error(this.translate("mainExtension.builtInCannotUninstall"));
		}
		// 本地 .ts/目录扩展不在 pi package 列表里，pi remove 会报 No matching package；
		// 例如 orca-agent-status.ts 只能直接删文件。
		// Snapshot is a registered Pi package even when Pi emits its relative source.
		// Removing it deregisters the package; it must never enter filesystem trash.
		if (this.isLocalFileExtension(normalized) && !isAppSnapshotSource(normalized)) {
			await this.removeLocalExtension(normalized);
		} else {
			await this.runPi(["remove", normalized, ...(scope === "project" ? ["-l"] : [])], 30_000);
		}
		await this.clearDisabledEntry(normalized, scope);
		if (scope !== "project") await this.recordComputerPluginRemoval(normalized, true);
		// 列表已变，清缓存，避免 UI 继续读到旧安装态。
		this.invalidateListCache();
	}

	/** Install globally or in the selected pi 0.85 project scope. */
	async install(source: string, options: { projectRoot?: string } = {}): Promise<string> {
		if (typeof source !== "string" || source.length > 2048) throw new Error(this.translate("mainExtension.nameRequired"));
		const normalized = source.trim();
		if (!normalized || normalized.startsWith("-") || /[\r\n\0]/.test(normalized)) throw new Error(this.translate("mainExtension.nameRequired"));
		const installSource = await resolveOptionalExtensionInstallSource(normalized, this.builtInRoots);
		const args = ["install", installSource, ...(options.projectRoot ? ["-l"] : [])];
		const result = await this.runPi(args, 120_000, {
			offline: false,
			cwd: options.projectRoot,
			projectInstall: Boolean(options.projectRoot),
		});
		this.invalidateListCache();
		if (!options.projectRoot) await this.recordComputerPluginRemoval(installSource, false);
		return `${result}${await this.applyComputerRuntimePatch(installSource, options.projectRoot)}`;
	}

	private async applyComputerRuntimePatch(source?: string, projectRoot?: string): Promise<string> {
		if (process.platform !== "win32" || this.wslEnvironment) return "";
		if (source && !matchesExtensionPackage({ id: source, source, scope: "user" }, COMMUNITY_COMPUTER_PACKAGE)) return "";
		const roots = projectRoot ? [join(projectRoot, ".pi", "npm", "node_modules", "@injaneity", "pi-computer-use")] : [join(this.agentDir, "npm", "node_modules", "@injaneity", "pi-computer-use")];
		for (const root of roots) {
			const result = await patchInstalledComputerUse(root);
			if (result.status === "missing") continue;
			if (result.status === "source-changed" || result.status === "unsupported-version") {
				return `\n${this.translate("mainExtension.computerUsePatchUnverified")}`;
			}
		}
		return "";
	}

	private async recordComputerPluginRemoval(source: string, removed: boolean): Promise<void> {
		const packageName = isAppSnapshotSource(source) ? APP_SNAPSHOT_PACKAGE : matchesExtensionPackage({ id: source, source, scope: "user" }, COMMUNITY_COMPUTER_PACKAGE) ? COMMUNITY_COMPUTER_PACKAGE : null;
		if (!packageName) return;
		const previous = this.getPiDeckSettings().removedComputerPlugins ?? [];
		const next = previous.filter((name) => name !== packageName);
		if (removed) next.push(packageName);
		if (previous.length === next.length && previous.every((name, index) => name === next[index])) return;
		await this.patchPiDeckSettings({ removedComputerPlugins: next });
	}

	async checkPiUpdate(): Promise<PiUpdateCheckResult> {
		try {
			const settings = this.getSettings();
			const status = await this.locator.check(settings.customPiPath, settings.wslEnabled, settings.wslDistro, settings.wslUser);
			if (!status.installed) return { hasUpdate: false, error: this.translate("mainExtension.piNotInstalled") };
			const latestVersion = await this.npmViewVersion("@earendil-works/pi-coding-agent");
			return {
				currentVersion: status.version,
				latestVersion,
				hasUpdate: compareVersions(latestVersion, status.version ?? "0.0.0") > 0,
			};
		} catch (error) {
			console.error("[ExtensionManager] Pi update check failed", error);
			return { hasUpdate: false, error: `${this.translate("mainExtension.updateCheckFailed")} ${error instanceof Error ? error.message : String(error)}` };
		}
	}

	async updatePi(onProgress?: (progress: import("../../shared/types/app").PiUpdateProgress) => void): Promise<PiCliUpdateResult> {
		onProgress?.({ phase: "checking" });
		const check = await this.checkPiUpdate();
		if (check.error) throw new Error(check.error);
		if (!check.hasUpdate) {
			return {
				command: "pi update pi",
				output: this.translate("mainExtension.noUpdate", {
					current: check.currentVersion ?? "unknown",
					latest: check.latestVersion ?? "unknown",
				}),
				updated: false,
			};
		}
		if (isManagedDistribution() && !this.wslEnvironment) {
			if (!check.latestVersion) throw new Error(this.translate("mainExtension.updateCheckFailed"));
			const result = await updateManagedPi(check.latestVersion, onProgress);
			this.piVersion = null;
			this.piVersionPromise = null;
			this.invalidateListCache();
			return result;
		}
		onProgress?.({ phase: "installing" });
		const output = await this.runPi(["update", "pi"], 120_000, { offline: false });
		onProgress?.({ phase: "done" });
		return this.toUpdateResult("pi update pi", output, true);
	}

	async updateExtensions(): Promise<PiCliUpdateResult> {
		const output = await this.runPi(["update", "--extensions"], 120_000, { offline: false });
		// 更新后版本信息变化，强制下次 list 重新获取。
		this.invalidateListCache();
		return this.toUpdateResult("pi update --extensions", `${output}${await this.applyComputerRuntimePatch()}`, true);
	}

	/** 更新单个扩展：`pi update <source>`，source 与 list 输出一致（如 npm:context-mode）。 */
	async updateExtension(source: string): Promise<PiCliUpdateResult> {
		if (isAppSnapshotSource(source)) {
			const installed = (await this.list()).extensions.find((extension) => matchesExtensionPackage(extension, APP_SNAPSHOT_PACKAGE));
			if (!installed) throw new Error("Pi Snapshot is not installed; install it explicitly first.");
			const release = await getAppSnapshotRelease(this.builtInRoots);
			if (installed.currentVersion && compareVersions(release.version, installed.currentVersion) <= 0) return this.toUpdateResult("Pi Snapshot update", `Pi Snapshot ${installed.currentVersion}: current local release`, false);
			await resolveOptionalExtensionInstallSource(APP_SNAPSHOT_INSTALL_SOURCE, this.builtInRoots);
			this.invalidateListCache();
			return this.toUpdateResult("Pi Snapshot update", `Pi Snapshot ${release.version}: independent package updated; restart the idle Agent to apply`, true);
		}
		const output = await this.runPi(["update", source], 120_000, { offline: false });
		// 更新后版本信息变化，强制下次 list 重新获取。
		this.invalidateListCache();
		return this.toUpdateResult(`pi update ${source}`, `${output}${await this.applyComputerRuntimePatch(source)}`, true);
	}

	private checkingUpdate = false;

	/** Only allow an installed, unambiguous user package through the guarded queue. */
	async updateCheckedExtension(source: string, targetVersion?: string): Promise<PiCliUpdateResult> {
		if (this.checkingUpdate) throw new Error(this.translate("mainExtension.commandFailed"));
		this.checkingUpdate = true;
		try {
			const installed = (await this.list(false)).extensions.filter((entry) => !entry.builtIn && entry.source === source);
			const [before] = installed;
			if (installed.length !== 1 || before?.scope !== "user" || (!npmTrackingSpec(source) && !isAppSnapshotSource(source)) || !before.currentVersion) {
				throw new Error(this.translate("mainExtension.versionCheckFailed"));
			}
			const result = await this.updateExtension(source);
			const after = (await this.list(false)).extensions.find((entry) => entry.source === source && entry.scope === "user");
			if (!after?.currentVersion) throw new Error(this.translate("mainExtension.versionCheckFailed"));
			const changed = compareVersions(after.currentVersion, before.currentVersion);
			const target = targetVersion ?? before.latestVersion;
			// A successful CLI exit can still leave the old (or a lagging mirror) version installed.
			const reached = !target || after.currentVersion === target ||
				(/^v?\d+\.\d+\.\d+$/.test(after.currentVersion) && compareVersions(after.currentVersion, target) >= 0);
			const failed = result.failed || changed < 0 || !reached;
			return { ...result, installedVersion: after.currentVersion, updated: !failed && changed > 0, failed };
		} finally {
			this.invalidateListCache();
			this.checkingUpdate = false;
		}
	}

	private async enrichExtensionVersion(extension: PiExtensionSummary, latest: (spec: string) => Promise<string>): Promise<PiExtensionSummary> {
		if (matchesExtensionPackage(extension, APP_SNAPSHOT_PACKAGE) && this.builtInRoots) {
			try {
				const release = await getAppSnapshotRelease(this.builtInRoots);
				const currentVersion = await this.readInstalledVersion(extension.path);
				return { ...extension, currentVersion, latestVersion: release.version, hasUpdate: Boolean(currentVersion && compareVersions(release.version, currentVersion) > 0) };
			} catch (error) {
				return { ...extension, updateError: String(error) };
			}
		}
		const packageName = npmTrackingSpec(extension.source);
		if (!packageName) return this.enrichGitVersion(extension);
		try {
			const latestVersion = await latest(packageName);
			const currentVersion = extension.currentVersion;
			return {
				...extension,
				currentVersion,
				latestVersion,
				hasUpdate: Boolean(currentVersion && latestVersion && compareVersions(latestVersion, currentVersion) > 0),
			};
		} catch {
			return { ...extension, updateError: this.translate("mainExtension.versionCheckFailed") };
		}
	}

	private async enrichGitVersion(extension: PiExtensionSummary): Promise<PiExtensionSummary> {
		const source = githubPackageSource(extension.source);
		if (!source || !extension.path) return extension;
		const cwd = this.wslEnvironment ? toWindowsHostPath(extension.path, this.wslEnvironment) : extension.path;
		const options = { cwd, windowsHide: true, timeout: 5000, encoding: "utf8" as const };
		try {
			const executable = currentGitExecutable();
			const local = await execFileAsync(executable, ["rev-parse", "--verify", "HEAD"], options);
			const upstream = source.ref ? "" : await execFileAsync(executable, ["rev-parse", "--symbolic-full-name", "@{upstream}"], options).then((result) => result.stdout, () => "");
			// A configured non-origin tracking remote needs its own verified source.
			if (!source.ref && upstream && !upstream.startsWith("refs/remotes/origin/")) return extension;
			const ref = gitPackageTrackingRef(source.ref, upstream);
			const url = `https://api.github.com/repos/${source.owner}/${source.repo}/commits/${encodeURIComponent(ref ?? "HEAD")}`;
			const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "error", headers: { Accept: "application/vnd.github+json" } });
			if (!response.ok) throw new Error("GitHub revision is unavailable");
			const { sha } = await response.json() as { sha?: string };
			const currentCommit = local.stdout.trim();
			if (!/^[0-9a-f]{40}$/i.test(currentCommit) || typeof sha !== "string" || !/^[0-9a-f]{40}$/i.test(sha)) throw new Error("Invalid commit");
			return { ...extension, gitUpdate: { currentCommit, remoteCommit: sha, ref } };
		} catch {
			return { ...extension, updateError: this.translate("mainExtension.versionCheckFailed") };
		}
	}

	private async readInstalledVersion(path?: string) {
		if (!path) return undefined;
		const hostPath = this.wslEnvironment ? toWindowsHostPath(path, this.wslEnvironment) : path;
		const raw = await readFile(join(hostPath, "package.json"), "utf8");
		const parsed = JSON.parse(raw) as { version?: string };
		return parsed.version;
	}

	private npmViewVersion(packageName: string, registry?: PluginRegistryUrl) {
		const managed = isManagedDistribution() && !this.wslEnvironment ? resolveManagedPiRuntime() : null;
		// Managed builds keep their bundled Node/npm; only external installs read this override.
		const configured = managed ? ["npm"] : readConfiguredNpmCommand(join(this.agentDir, "settings.json"));
		const args = ["view", packageName, "version"];
		// Pi 内核继续沿用原有策略：托管版固定官方源，外部版遵循原命令配置。
		if (managed || registry) args.push("--registry", registry ?? OFFICIAL_NPM_REGISTRY);
		const invocation = managed
			? { command: managed.node, args: [join(dirname(managed.node), "node_modules", "npm", "bin", "npm-cli.js"), ...args], shell: false, pathPrefix: undefined, windowsVerbatimArguments: false }
			: this.locator.createInvocation(configured[0], [...configured.slice(1), ...args]);
		const env = this.locator.createProcessEnv(this.getSettings(), invocation.pathPrefix);
		return new Promise<string>((resolve, reject) => {
			execFile(
				invocation.command,
				invocation.args,
				{
					env: registry ? pluginRegistryEnv(env, registry) : env,
					shell: invocation.shell,
					windowsHide: true,
					timeout: 30_000,
					encoding: "utf8",
					windowsVerbatimArguments: invocation.windowsVerbatimArguments,
				},
				(error, stdout, stderr) => {
					if (error) {
						// Electron 启动环境经常缺少用户 shell PATH；通过 PiLocator 补齐 PATH 后仍失败时，把 stderr 透出给设置页。
						reject(new Error((stderr || error.message).trim()));
						return;
					}
					resolve(stdout.trim());
				},
			);
		});
	}

	private toUpdateResult(command: string, output: string, updated: boolean): PiCliUpdateResult {
		return { command, output: output.trim(), updated };
	}

	/**
	 * 开关扩展：enabled=false 写入 PiDeck settings 的 disabledExtensions（scope+source），
	 * 启动 RPC 时由白名单模式生效；enabled=true 从列表移除。
	 * 本地自动发现扩展同时更新 Pi 原生精确路径规则，避免 !glob 阻止重新启用。
	 */
	async setEnabled(source: string, enabled: boolean, scope: PiExtensionSummary["scope"] = "user"): Promise<void> {
		// 禁用动作受版本门槛约束：白名单机制（--no-extensions + -e）依赖 pi >= 0.60
		// 的目录/包源语义，过低版本禁用不生效（还会导致白名单降级），这里直接拒绝并提示。
		// 启用/移除禁用条目无风险（只是回到默认发现），不做检查；版本未知（getPiVersion 为
		// null，如 pi 未安装/探测失败）时放行，避免拦截其他流程。
		if (!enabled) {
			const version = await this.getPiVersion();
			const minor = parsePiMinorVersion(version);
			if (minor !== null && minor < MIN_PI_MINOR_VERSION_FOR_EXTENSION_WHITELIST) {
				throw new Error(this.translate("mainExtension.piVersionTooOldForDisable", { version: version ?? "?" }));
			}
		}
		if (scope === "user" && !isBuiltInExtensionName(source.trim())) {
			const local = (await this.scanLocalExtensions()).find((entry) => entry.source === source.trim());
			if (local?.path) {
				const entries = discoverExtensionEntries(join(this.agentDir, "extensions")).filter((entry) => relative(join(this.agentDir, "extensions"), entry).split(sep)[0] === source.trim());
				await updateNativeResourceSettings(join(this.agentDir, "settings.json"), "extensions", entries, enabled);
			}
		}
		const current = this.getPiDeckSettings().disabledExtensions ?? [];
		const key = (entry: DisabledExtensionEntry) => `${entry.scope}:${entry.source}`;
		// 同 scope+source 只保留一条；不同 scope（user/project）相互独立，同名可在一处禁用、另一处启用。
		const next = current.filter((entry) => key(entry) !== `${scope}:${source.trim()}`);
		if (!enabled) {
			next.push({ scope, source: source.trim() });
		}
		await this.patchPiDeckSettings({ disabledExtensions: next });
		// 开关状态变化后同步清缓存，避免 UI 显示旧 enabled。
		this.invalidateListCache();
	}

	/** 当前禁用的扩展条目（PiDeck settings，白名单模式依据）。 */
	getDisabledExtensions(): DisabledExtensionEntry[] {
		return this.getPiDeckSettings().disabledExtensions ?? [];
	}

	/**
	 * 白名单总开关是否关闭（true = 不走 -e 白名单，默认加载全部扩展）。
	 * 默认 false：有禁用列表时 PiProcess 才启用白名单模式。
	 */
	isWhitelistDisabled(): boolean {
		return Boolean(this.getPiDeckSettings().disableExtensionWhitelist);
	}

	/**
	 * 切换白名单总开关（UI：扩展列表上方「禁用 -e 参数」按钮）。
	 * 开启后 PiProcess 不再注入 --no-extensions/-e，pi 默认加载全部扩展，
	 * 禁用列表暂不生效——用于防御个别扩展的白名单注入导致 RPC 启动失败。
	 * 开关变化不影响扩展列表本身，无需 invalidateListCache。
	 */
	async setWhitelistDisabled(enabled: boolean): Promise<void> {
		await this.patchPiDeckSettings({ disableExtensionWhitelist: Boolean(enabled) });
	}

	/**
	 * --no-approve 标志在 pi 0.79.0 引入。检测本地安装的 pi 版本是否支持。
	 */
	private async noApproveSupported(): Promise<boolean> {
		const version = await this.getPiVersion();
		if (!version) return false;
		const match = version.match(/^(\d+)\.(\d+)/);
		if (!match) return false;
		const major = parseInt(match[1], 10);
		const minor = parseInt(match[2], 10);
		// pi >= 0.79.0 或 1.x+ 都支持 --no-approve
		return major > 0 || minor >= 79;
	}

	private async getPiVersion(): Promise<string | null> {
		if (this.piVersion) return this.piVersion;
		if (this.piVersionPromise) return this.piVersionPromise;
		this.piVersionPromise = this.detectPiVersion();
		return this.piVersionPromise;
	}

	private async detectPiVersion(): Promise<string | null> {
		try {
			const settings = this.getSettings();
			const status = await this.locator.check(settings.customPiPath, settings.wslEnabled, settings.wslDistro, settings.wslUser);
			if (status.installed && status.version) {
				this.piVersion = status.version;
				return status.version;
			}
		} catch {
			// 版本检测失败时静默处理，后续调用方会 fallback 为不支持 --no-approve
		}
		return null;
	}

	private async runPi(args: string[], timeout: number, options: { offline?: boolean; cwd?: string; projectInstall?: boolean } = {}): Promise<string> {
		// 项目安装必须让 pi 读取已通过 PiDeck trust 校验的项目资源；--no-approve 会绕过该路径。
		const finalArgs = [...args];
		if (!options.projectInstall && (await this.noApproveSupported())) {
			finalArgs.push("--no-approve");
		}
		const settings = this.getSettings();
		// 设置页装扩展可以等 WSL which；不能在 resolveCommand 里同步卡住主进程。
		if (settings.wslEnabled && settings.wslDistro && settings.wslUser) {
			await this.locator.warmWslCommand(settings.wslDistro, settings.wslUser);
		}
		const runtimeCwd = options.cwd && this.wslEnvironment ? toWslLinuxPath(options.cwd, this.wslEnvironment) : options.cwd;
		const command = this.locator.resolveCommand(settings.customPiPath, settings.wslEnabled, settings.wslDistro, settings.wslUser);
		const invocation = this.locator.createInvocation(command, finalArgs, {
			wslCwd: this.wslEnvironment && runtimeCwd ? runtimeCwd : undefined,
		});
		const baseEnv = this.locator.createProcessEnv(settings, invocation.pathPrefix, invocation.wsl);
		const npmPlugin = (args[0] === "install" || args[0] === "update") && (args[1]?.startsWith("npm:") || args[1] === "--extensions");
		const env = npmPlugin ? pluginRegistryEnv(baseEnv, pluginRegistryUrl(settings.pluginRegistry), Boolean(invocation.wsl)) : baseEnv;
		// list/remove 默认走离线模式避免配置页被网络拖慢；store install 与 update 显式允许联网，
		// 否则 pi 只会返回简化的结果，无法真正完成包安装/更新。
		if (options.offline !== false) env.PI_OFFLINE = "1";
		return new Promise<string>((resolve, reject) => {
			execFile(
				invocation.command,
				invocation.args,
				{
					env,
					...(invocation.wsl ? {} : { cwd: runtimeCwd }),
					shell: invocation.shell,
					windowsHide: true,
					timeout,
					encoding: "utf8",
					windowsVerbatimArguments: invocation.windowsVerbatimArguments,
				},
				(error, stdout) => {
					if (error) {
						console.error("[ExtensionManager] pi command failed", { command: args[0], code: error.code });
						reject(new Error(this.translate("mainExtension.commandFailed")));
						return;
					}
					resolve(stdout);
				},
			);
		});
	}

	private parseListOutput(raw: string): PiExtensionSummary[] {
		const result: PiExtensionSummary[] = [];
		let scope: PiExtensionSummary["scope"] = "unknown";
		let pending: PiExtensionSummary | null = null;

		for (const line of raw.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed) continue;
			if (/^User packages:/i.test(trimmed)) {
				scope = "user";
				pending = null;
				continue;
			}
			if (/^Project packages:/i.test(trimmed)) {
				scope = "project";
				pending = null;
				continue;
			}

			if (pending && !pending.path && /^\s{4,}\S/.test(line)) {
				pending.path = trimmed;
				continue;
			}

			const localPackageLine = /^\s{2}\S/.test(line) && (isAbsolute(trimmed) || /^(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|~[\\/])/.test(trimmed));
			if (/^(?:npm|file|github|git|https?):/i.test(trimmed) || localPackageLine) {
				// pi list 对「过滤式安装」的包在 source 后追加 " (filtered)" 标记
				// （settings.json 里 packages 条目是对象形式，只选择性加载列出的资源）。
				// source 必须剥离该后缀：卸载/更新/版本查询都以 source 为参数，
				// 带后缀时 pi remove / pi update / npm view 都找不到目标。
				const isFiltered = trimmed.endsWith(FILTERED_SUFFIX);
				const source = isFiltered ? trimmed.slice(0, -FILTERED_SUFFIX.length) : trimmed;
				pending = {
					id: `${scope}:${source}`,
					source,
					scope,
					...(isFiltered ? { filtered: true } : {}),
				};
				result.push(pending);
				continue;
			}

			if (pending && !pending.path) {
				pending.path = trimmed;
			}
		}

		return result;
	}
}

/**
 * 当前参与冲突检测的内置扩展与关键词。
 * todo / plan / ask：三方包名含关键词即视为功能冲突；其它内置扩展暂不自动互斥。
 */
export const BUILT_IN_CONFLICT_KEYWORDS = [
	["pi-deck-todo.ts", "todo"],
	["pi-deck-plan-mode.ts", "plan"],
	["pi-deck-goal-mode.ts", "goal"],
	["pi-deck-ask-question.ts", "ask"],
] as const;

/**
 * 固定关键词冲突匹配：清理协议/作用域后，包名是否包含指定关键词。
 * 例：rpiv-todo、my-plan-helper 命中；context-mode 不含 plan/todo 不命中。
 */
export function extensionNameMatches(source: string, keyword: string): boolean {
	const clean = source
		.replace(/^(?:npm|file|github|git|https?):/i, "")
		.replace(/\.ts$/, "")
		.replace(/@[^/]+\//, "")
		.toLowerCase();
	return clean.includes(keyword.toLowerCase());
}
