import { Button } from "../components/ui-shadcn/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../components/ui-shadcn/select";
import { showNotice } from "../utils/notice";
import { writeClipboard } from "../utils/clipboard";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue, useSetAtom, useStore } from "jotai";
import { ArrowLeft, ArrowRight, Blocks, Code2, Copy, Download, ExternalLink, Languages, Monitor, Network, Palette, Package, ScanLine, ScrollText, SearchCheck, Sparkles, Star, Target, Zap } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { PiPackageCatalog, PiPackageCatalogItem, PiPackageCatalogQuery, PiPackageRecentItem, PiExtensionSummary } from "../../../shared/types";
import { getI18nLocale, t } from "../i18n";
import { ecosystemCopy } from "../i18n/ecosystemCopy";
import { StoreSearchBar } from "./StoreSearchBar";
import { matchesExtensionInstallSource } from "../../../shared/extensionPackageIdentity";
import { extensionInventoryMutationCountAtom, extensionInventoryRevisionAtom } from "../atoms/extension-inventory-atoms";
import { computerCapabilityCopy } from "../i18n/computerCapabilityCopy";
import { computerPluginUpdateStatusAtom } from "../atoms/computer-plugin-atoms";

/**
 * 扩展商店（pi.dev Package Catalog）视图。
 *
 * 数据源是主进程抓取的 pi.dev 目录页（无公开 JSON API），本组件只负责
 * 查询参数（搜索/类型/排序/页码）与展示；安装复用扩展管理的 install 链路
 * （`pi install npm:<name>`），安装成功后通过 onInstalled 通知父级刷新已安装列表。
 */

const api = (
	window as unknown as {
		piDesktop: {
			extensions: {
				catalog: (query: PiPackageCatalogQuery) => Promise<PiPackageCatalog>;
				install: (source: string, projectId?: string) => Promise<string>;
				translateDescription: (name: string, description: string) => Promise<string>;
			};
		};
	}
).piDesktop;

/** 类型过滤选项（对应目录页 type 参数；空 = 全部）。 */
const TYPE_OPTIONS: Array<{ value: string; label: string }> = [
	{ value: "", label: "all" },
	{ value: "extension", label: "extension" },
	{ value: "skill", label: "skill" },
	{ value: "prompt", label: "prompt" },
	{ value: "theme", label: "theme" },
];

const FEATURED_PACKAGES: Array<{ item: PiPackageCatalogItem; category: string; icon: LucideIcon }> = [
	{
		item: {
			name: "piagent-app-snapshot",
			description: "Local application snapshots with Windows-MCP accessibility tree, screenshots, and per-call consent",
			types: ["extension"],
			searchText: "piagent-app-snapshot snapshot application UI tree 应用快照",
			installSource: "local:piagent-app-snapshot",
			pageUrl: "https://github.com/CursorTouch/Windows-MCP",
		},
		category: "mcp",
		icon: ScanLine,
	},
	{
		item: {
			name: "@injaneity/pi-computer-use",
			description: "Community desktop automation for Windows, macOS and Linux, with semantic UI observation and actions",
			types: ["extension"],
			searchText: "pi-computer-use computer windows UI automation 电脑控制",
			installSource: "npm:@injaneity/pi-computer-use",
			pageUrl: "https://pi.dev/packages/@injaneity/pi-computer-use",
			githubUrl: "https://github.com/injaneity/pi-computer-use",
		},
		category: "mcp",
		icon: Monitor,
	},
	{ item: { name: "pi-mcp-adapter", description: "MCP adapter extension for Pi coding agent", types: ["extension"], searchText: "pi-mcp-adapter mcp", installSource: "npm:pi-mcp-adapter", pageUrl: "https://pi.dev/packages/pi-mcp-adapter" }, category: "mcp", icon: Network },
	{ item: { name: "pi-web-access", description: "Web search, URL fetching, GitHub, PDF, and video research tools", types: ["extension"], searchText: "pi-web-access web search github", installSource: "npm:pi-web-access", pageUrl: "https://pi.dev/packages/pi-web-access" }, category: "web", icon: SearchCheck },
	{ item: { name: "pi-subagents", description: "Delegation and scripted multi-agent workflows for Pi", types: ["extension"], searchText: "pi-subagents multi-agent delegation", installSource: "npm:pi-subagents", pageUrl: "https://pi.dev/packages/pi-subagents" }, category: "agents", icon: Code2 },
	{ item: { name: "pi-goal-x", description: "Persistent goals with planning, progress, and completion review", types: ["extension"], searchText: "pi-goal-x goal planning", installSource: "npm:pi-goal-x", pageUrl: "https://pi.dev/packages/pi-goal-x" }, category: "goal", icon: Target },
	{ item: { name: "pi-lens", description: "LSP, linters, formatters, type checks, and code structure tools", types: ["extension"], searchText: "pi-lens lsp lint code", installSource: "npm:pi-lens", pageUrl: "https://pi.dev/packages/pi-lens" }, category: "coding", icon: Code2 },
	{ item: { name: "pi-rtk-optimizer", description: "RTK command rewriting and tool-output compaction", types: ["extension"], searchText: "pi-rtk-optimizer rtk token", installSource: "npm:pi-rtk-optimizer", pageUrl: "https://pi.dev/packages/pi-rtk-optimizer" }, category: "efficiency", icon: Zap },
	{ item: { name: "pi-hermes-memory", description: "Persistent memory and session search for Pi", types: ["extension", "skill"], searchText: "pi-hermes-memory memory search", installSource: "npm:pi-hermes-memory", pageUrl: "https://pi.dev/packages/pi-hermes-memory" }, category: "memory", icon: Sparkles },
	{ item: { name: "bigpowers", description: "Software-engineering skills for planning, implementation, and review", types: ["skill"], searchText: "bigpowers software engineering skills", installSource: "npm:bigpowers", pageUrl: "https://pi.dev/packages/bigpowers" }, category: "coding", icon: Code2 },
	{
		item: { name: "@dietrichgebert/ponytail", description: "A practical preference for small, testable agent changes", types: ["skill"], searchText: "ponytail token efficient engineering skill", installSource: "npm:@dietrichgebert/ponytail", pageUrl: "https://pi.dev/packages/@dietrichgebert/ponytail" },
		category: "efficiency",
		icon: Zap,
	},
	{ item: { name: "superpowers-zh", description: "Chinese software-engineering skills for coding agents", types: ["skill"], searchText: "superpowers-zh chinese coding skills", installSource: "npm:superpowers-zh", pageUrl: "https://pi.dev/packages/superpowers-zh" }, category: "coding", icon: Sparkles },
];

function packageTypeLabel(type: string): string {
	if (type === "extension") return t("config.extensionStoreTypeExtension");
	if (type === "skill") return t("config.extensionStoreTypeSkill");
	if (type === "prompt") return t("config.extensionStoreTypePrompt");
	if (type === "theme") return t("config.extensionStoreTypeTheme");
	return type;
}

function recommendationCategoryLabel(category: string): string {
	if (category === "mcp") return t("config.extensionStoreRecommendationCategory.mcp");
	if (category === "web") return t("config.extensionStoreRecommendationCategory.web");
	if (category === "agents") return t("config.extensionStoreRecommendationCategory.agents");
	if (category === "goal") return t("config.extensionStoreRecommendationCategory.goal");
	if (category === "coding") return t("config.extensionStoreRecommendationCategory.coding");
	if (category === "efficiency") return t("config.extensionStoreRecommendationCategory.efficiency");
	if (category === "memory") return t("config.extensionStoreRecommendationCategory.memory");
	return category;
}

const FEATURED_PACKAGE_IDS = new Set([
	"piagent-app-snapshot",
	"@injaneity/pi-computer-use",
	"pi-mcp-adapter",
	"pi-subagents",
	"pi-web-access",
	"pi-goal-x",
	"pi-mcp-extension",
	"pi-lens",
	"pi-background-tasks",
	"@tintinweb/pi-subagents",
	"@quintinshaw/pi-dynamic-workflows",
	"@juicesharp/rpiv-ask-user-question",
	"@juicesharp/rpiv-todo",
	"pi-hermes-memory",
	"pi-memory",
	"pi-session-hoarder",
	"pi-rtk-optimizer",
	"pi-fff",
	"pi-plan-mode",
	"@narumitw/pi-goal",
]);

const PACKAGE_SUMMARIES_ZH: Record<string, string> = {
	"piagent-app-snapshot": "本地独立扩展：经逐次确认读取 Windows-MCP 控件树和截图，再附加到当前会话。未触发时不读取窗口，不自动请求模型。",
	"@injaneity/pi-computer-use": "社区电脑控制扩展，支持 Windows、macOS、Linux 的语义控件观察与操作；与当前 Windows-MCP 集成是不同插件，可单独安装和更新。",
	"pi-mcp-adapter": "把 MCP 服务器提供的工具接入 Pi，并通过 Pi 包配置管理连接。",
	"pi-subagents": "委派有边界的子任务，并运行脚本化多 Agent 工作流。",
	"pi-web-access": "为 Pi 增加网页搜索、URL 抓取、GitHub 仓库克隆、PDF 与 YouTube 内容理解等能力。",
	"@pi-lab/webfetch": "通过 WebFetch 工具抓取网页内容，供 Pi 编程 Agent 使用。",
	"@agimon-ai/cbridge": "为 Pi 接入 Claude Code 提供方，并支持委派任务。",
	"@agimon-ai/log-sink-mcp": "MCP 日志接收服务，支持 HTTP 写入与 AI 分析。",
	kankaku: "记录 Agent 每条提示词的工作时间，排除等待用户期间；关联子 Agent 并查看任务和会话耗时。",
	"pi-crawl4ai": "为 Pi 接入 Crawl4AI，并用 Trafilatura 提取网页正文，减少无关内容和 token 消耗。",
	"pi-asterisk-tui": "美化 Pi 编程 Agent 终端界面，支持对话折叠、任务仪表盘、运行数据和双语设置。",
	"@akagilnc/pi-workflow-roles": "为 Pi 提供与特定工作流绑定的角色配置。",
	"@cratis/pi": "将 Cratis AI 服务接入 Pi，并结合已有项目配置。",
	"@difflab/pi": "为 Pi 编程 Agent 提供一组工具和技能。",
	"agent-comms": "为不同 Agent 框架提供通信网格，支持房间、私信、在线状态和 TCP 实时消息推送。",
	"jorgex-pi": "面向 JorgeX 框架的 Pi 原生运行时包。",
	"ajevt-browser": "为 Pi、OpenCode V2 和 MCP 提供有边界的快速浏览器通道，底层仅使用 agent-browser。",
	"pi-harness-runtime": "实验性自主编码执行器与 /usage 状态显示；官方提示尚不适合生产使用，功能可能变化。",
	"@each1024/pi-mini-mode": "精简 Pi 状态栏，显示实时用量，并提供适配主题的设置预览和可配置进度条。",
	"@wbline/pi-dynamic-models": "启动时从已配置的 API 服务发现模型，减少手动维护模型列表。",
	"pi-quiver": "个人 Pi 工具包，包含安全抓取、文档转 Markdown、会话命名、启动横幅和服务卡顿监控。",
	"qni-cli": "用于 Qni CoResearcher 的量子电路命令行工具与 Pi Skill。",
	"@jl1990/pi-scheduler": "为 Pi Agent 安排提醒、定时命令和自动唤醒任务，适合 CI 轮询等流程。",
	"pi-web-codex": "在本地托管网页，辅助 Pi 编码 Agent 工作流。",
	"@giladbarnea/pi-simple-team": "把多个 Pi Agent 组织成实时协作小队。",
	"ytdb-slate": "多 Agent 编排扩展，提供有界子任务、结构化摘要和风险驱动审查。",
	"@agent-plan/pi-adapter": "把 Agent Plan 规划流程接入 Pi，并使用 .planner/ 项目文件。",
	"billion-context": "上下文压缩与管理工具；实际效果取决于模型和配置，安装前请先核对兼容性。",
	"@companion-ai/feynman": "基于 Pi 的研究型命令行 Agent，面向论文与学术资料探索。",
	"@juicesharp/rpiv-ask-user-question": "让 Agent 用结构化选项向你确认关键问题，减少猜错需求。",
	"@langfuse/pi-observability-plugin": "把提示词、模型生成和工具调用写入 Langfuse，便于追踪和诊断。",
	"@juicesharp/rpiv-todo": "提供实时待办面板，跨扩展重载和上下文压缩保留任务状态。",
	"pi-goal-x": "添加 /goal 长期目标流程，支持规划、记录进度和独立完成审查。",
	"pi-lens": "接入语言服务器、检查器、格式化器和结构分析，提供实时代码反馈。",
	"pi-mcp-extension": "MCP 客户端扩展，可连接兼容 MCP 协议的服务器。",
	"@plannotator/pi-extension": "提供可标注的计划审阅界面，也可用于代码和 Pull Request 审查。",
	"pi-background-tasks": "管理后台 shell 任务、只读委派 Agent 和可复用工作流。",
	"@tintinweb/pi-subagents": "提供并行子 Agent、实时状态面板、自定义角色和工作流编排。",
	"@quintinshaw/pi-dynamic-workflows": "可恢复的动态工作流，支持真实模型路由、并行子 Agent 和成本记录。",
	bigpowers: "一组软件工程流程 Skills，覆盖规划、实现与审查；按需启用即可。",
	"billion-context-pi": "面向 Pi 的模型驱动上下文管理扩展；压缩质量和节省量需要按模型实测。",
	"@narumitw/pi-usage": "显示部分服务商的账户用量与 DeepSeek 余额，需要相应账户接口权限。",
	"@dietrichgebert/ponytail": "让编码 Agent 优先采用简单、可验证的实现方式。",
	"pi-claude-bridge": "通过 Claude Agent SDK 调用 Claude Code，并提供 AskClaude 工具；需要单独配置 Claude 账号或 API。",
	"pi-cc-extensions": "为 Pi 终端界面增加 Claude Code 风格的显示和常用小工具。",
	"@gotgenes/pi-permission-system": "为 Pi 工具调用增加可配置的权限限制。",
	"@schovest/pi-goal": "为单一目标提供自主推进流程。",
	"@moyai/pi-session-hoarder": "把会话归档到本地内容寻址存储，便于长期保存。",
	"@ff-labs/pi-fff": "为 Pi 增加模糊文件名和内容搜索。",
	"pi-memory": "用 qmd 在每日记录、长期记忆和临时区之间进行语义检索。",
	"pi-advisor-flow": "将顾问审查与执行流程组合起来，并支持配置扩展。",
	"pi-simplify": "检查近期改动，提出简化、统一和维护性方面的建议。",
	"superpowers-zh": "软件工程技能的中文增强版，覆盖规划、调试、实现和代码审查。",
	"cc-safety-net": "拦截高风险命令和敏感文件访问的安全钩子。",
	"@narumitw/pi-plan-mode": "提供只读的计划协作模式，适合先审方案再动代码。",
	"@amaster.ai/pi-memory-mem0": "接入 Mem0 语义记忆，支持自动记录、检索和 Agent 可调用的记忆工具。",
	"pi-btw": "在当前任务旁开启并行小对话，适合临时查证而不打断主线。",
	"pi-hermes-memory": "为 Pi 增加持久记忆、会话检索和敏感信息扫描功能。",
	"pi-web-search": "调用模型或供应商原生的网页搜索与链接上下文能力。",
	"pi-agent-browser-native": "把浏览器自动化工具接入 Pi，供 Agent 操作网页和浏览器流程。",
	"@mjasnikovs/pi-task": "用可恢复的任务流程编排规划、验证和委派工作。",
	"pi-rtk-optimizer": "优化 RTK 命令改写与工具输出压缩，减少编码任务中的上下文消耗。",
	"pi-goal-list-loop-audit": "为长任务提供目标队列、完成复核和持续审查循环。",
};

function packageTypeIcon(types: string[]) {
	if (types.includes("extension")) return Blocks;
	if (types.includes("skill")) return Sparkles;
	if (types.includes("prompt")) return ScrollText;
	if (types.includes("theme")) return Palette;
	return Package;
}

function packageTypeColor(types: string[]): string {
	if (types.includes("extension")) return "bg-sky-500/10 text-sky-600 dark:text-sky-400";
	if (types.includes("skill")) return "bg-violet-500/10 text-violet-600 dark:text-violet-400";
	if (types.includes("prompt")) return "bg-amber-500/10 text-amber-700 dark:text-amber-400";
	if (types.includes("theme")) return "bg-rose-500/10 text-rose-600 dark:text-rose-400";
	return "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400";
}

/** 格式化月下载量：与目录页口径一致（761442 → 761.4K）。 */
export function formatDownloads(count?: number): string {
	if (count === undefined) return "";
	if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
	if (count >= 1_000) return `${(count / 1_000).toFixed(1)}K`;
	return String(count);
}

/** 格式化发布时间为相对时间（毫秒时间戳 → "3d ago" 风格，使用中文/英文语境）。 */
export function formatPublishedAt(timestamp?: number, locale?: string): string {
	if (!timestamp) return "";
	const diff = Date.now() - timestamp;
	const minutes = Math.floor(diff / 60_000);
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);
	const isZh = locale?.startsWith("zh");
	if (minutes < 1) return isZh ? "刚刚" : "just now";
	if (minutes < 60) return isZh ? `${minutes} 分钟前` : `${minutes}m ago`;
	if (hours < 24) return isZh ? `${hours} 小时前` : `${hours}h ago`;
	if (days < 30) return isZh ? `${days} 天前` : `${days}d ago`;
	const months = Math.floor(days / 30);
	if (months < 12) return isZh ? `${months} 个月前` : `${months}mo ago`;
	return isZh ? `${Math.floor(months / 12)} 年前` : `${Math.floor(months / 12)}y ago`;
}

function formatRecentPublishedLabel(value: string | undefined, isChinese: boolean): string {
	if (!value) return "";
	if (!isChinese) return value;
	const relative = /^(\d+)\s*(mo|m|min|h|d|w|y)\s+ago$/i.exec(value.trim());
	if (!relative) return value;
	const unit = relative[2]!.toLowerCase();
	const translatedUnit: Record<string, string> = { mo: "个月", m: "分钟", min: "分钟", h: "小时", d: "天", w: "周", y: "年" };
	return `${relative[1]}${translatedUnit[unit]}前`;
}

export function ExtensionStoreTab(props: {
	/** 已安装扩展列表：用于标记商店卡片「已安装」并禁用安装按钮 */
	installedExtensions: PiExtensionSummary[];
	/** Selected project id; omitted for global pi install. */
	projectId?: string;
	/** Skills page starts on the official skill category; extensions page leaves all packages visible. */
	initialType?: string;
	/** 安装成功后触发（父级刷新扩展列表） */
	onInstalled?: () => void;
}) {
	const refreshInventory = useSetAtom(extensionInventoryRevisionAtom);
	const setManualChanges = useSetAtom(extensionInventoryMutationCountAtom);
	const store = useStore();
	const manualChanges = useAtomValue(extensionInventoryMutationCountAtom);
	const automaticUpdate = useAtomValue(computerPluginUpdateStatusAtom);
	const packageBusy = manualChanges > 0 || automaticUpdate.phase === "updating";
	const capabilityWords = computerCapabilityCopy();
	const [query, setQuery] = useState("");
	/** 已提交的搜索词：只有回车/搜索按钮触发才更新，避免每敲一个字符就打一次 pi.dev 目录 */
	const [appliedQuery, setAppliedQuery] = useState("");
	const [type, setType] = useState(props.initialType ?? "");
	const [sort, setSort] = useState<"downloads" | "recent">("downloads");
	const [page, setPage] = useState(1);
	const [catalog, setCatalog] = useState<PiPackageCatalog | null>(null);
	const [loading, setLoading] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [installing, setInstalling] = useState<string | null>(null);
	const [translations, setTranslations] = useState<Record<string, string>>({});
	const [translationErrors, setTranslationErrors] = useState<Record<string, boolean>>({});
	const [translating, setTranslating] = useState<string | null>(null);
	// 请求竞态防护：只采纳最后一次发起的请求结果（切页/改筛选时旧响应丢弃）
	const requestSeq = useRef(0);
	const searchInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		searchInputRef.current?.focus();
	}, []);

	const load = useCallback(
		async (opts: { page?: number; refresh?: boolean } = {}) => {
			const seq = ++requestSeq.current;
			setLoading(true);
			setError(null);
			try {
				const data = await api.extensions.catalog({
					page: opts.page ?? page,
					query: appliedQuery.trim(),
					type,
					sort,
					...(opts.refresh ? { refresh: true } : {}),
				});
				if (seq !== requestSeq.current) return; // 已被更新的请求覆盖
				setCatalog(data);
				setPage(data.page);
			} catch (err) {
				if (seq !== requestSeq.current) return;
				console.error("[ExtensionStore] Catalog failed", err);
				setError(t("config.extensionStoreLoadError"));
			} finally {
				if (seq === requestSeq.current) setLoading(false);
			}
		},
		[page, appliedQuery, type, sort],
	);

	// 搜索词不参与自动加载：只在 appliedQuery / 类型 / 排序 变化时回到第一页重新加载；
	// 挂载时该 effect 同样执行，即为首次加载
	useEffect(() => {
		void load({ page: 1 });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [appliedQuery, type, sort]);

	/** 手动提交搜索（回车 / 搜索按钮）：词未变化时直接重载（按钮语义含 refresh，可绕过目录缓存） */
	const submitSearch = (refresh = false) => {
		if (query.trim() === appliedQuery.trim()) {
			void load({ page: 1, ...(refresh ? { refresh: true } : {}) });
		} else {
			// appliedQuery 变化会命中上面的 effect，自动回到第一页
			setAppliedQuery(query);
		}
	};

	/** npm、固定版本和本地包路径均按真实 package name 判断，避免重复安装。 */
	const isInstalled = useCallback((item: Pick<PiPackageCatalogItem, "installSource">) => props.installedExtensions.some((ext) => matchesExtensionInstallSource(ext, item.installSource)), [props.installedExtensions]);

	const handleInstall = async (item: Pick<PiPackageCatalogItem, "name" | "installSource">) => {
		if (installing || isInstalled(item) || store.get(extensionInventoryMutationCountAtom) > 0 || store.get(computerPluginUpdateStatusAtom).phase === "updating") return;
		setInstalling(item.installSource);
		setManualChanges((count) => count + 1);
		try {
			await api.extensions.install(item.installSource, props.projectId);
			refreshInventory((revision) => revision + 1);
			showNotice(t("config.extensionStoreInstalled", { name: item.name }), 2500);
			props.onInstalled?.();
		} catch (err) {
			console.error("[ExtensionStore] Install failed", err);
			showNotice(t("config.extensionStoreInstallError", { name: item.name }), 4500, "error");
		} finally {
			setInstalling(null);
			setManualChanges((count) => Math.max(0, count - 1));
		}
	};

	const handleOpenPage = (item: Pick<PiPackageCatalogItem, "pageUrl">) => {
		// 弹框内链接强制系统浏览器（与推荐包列表同规则：内置浏览器在 Dialog 下层不可见）
		window.piDesktop.app.openExternal(item.pageUrl, true);
	};

	const handleCopy = (item: Pick<PiPackageCatalogItem, "installSource">) => {
		const cmd = `pi install ${item.installSource}`;
		void writeClipboard(cmd);
		showNotice(t("app.codeCopied"), 1200);
	};

	const translationKey = (name: string, description: string) => `${name}\0${description}`;
	const packageTranslation = (item: Pick<PiPackageCatalogItem, "name" | "description">) => translations[translationKey(item.name, item.description)] ?? PACKAGE_SUMMARIES_ZH[item.name];
	const handleTranslate = async (item: Pick<PiPackageCatalogItem, "name" | "description">) => {
		const key = translationKey(item.name, item.description);
		if (translating || packageTranslation(item)) return;
		setTranslating(key);
		setTranslationErrors((current) => ({ ...current, [key]: false }));
		try {
			const result = await api.extensions.translateDescription(item.name, item.description);
			setTranslations((current) => ({ ...current, [key]: result }));
		} catch {
			setTranslationErrors((current) => ({ ...current, [key]: true }));
		} finally {
			setTranslating(null);
		}
	};
	const translateButton = (item: Pick<PiPackageCatalogItem, "name" | "description">) => {
		const key = translationKey(item.name, item.description);
		if (!isChinese || packageTranslation(item)) return null;
		return (
			<div className="mt-1 flex flex-wrap items-center gap-2">
				<Button variant="ghost" size="sm" className="h-7 px-1.5 text-[11px]" disabled={Boolean(translating)} title={t("config.extensionStoreTranslateHint")} onClick={() => void handleTranslate(item)}>
					<Languages size={13} className="mr-1" aria-hidden="true" />
					{translating === key ? t("config.extensionStoreTranslating") : t("config.extensionStoreTranslate")}
				</Button>
				{translationErrors[key] && <span className="text-[11px] text-danger">{t("config.extensionStoreTranslationFailed")}</span>}
			</div>
		);
	};

	const total = catalog?.total ?? 0;
	const lastPage = catalog?.lastPage ?? 1;
	const recentlyPublished = catalog?.recentlyPublished ?? [];
	const featuredPackages = FEATURED_PACKAGES.filter(({ item }) => !type || item.types.includes(type));
	const isChinese = getI18nLocale() === "zh-CN";

	return (
		<div className="prompt-store-tab">
			<div className="mb-3 flex items-start justify-between gap-3">
				<div>
					<h3 className="text-sm font-semibold text-text-primary">{ecosystemCopy().catalog}</h3>
					<p className="mt-1 text-caption text-muted-foreground">{ecosystemCopy().officialHint}</p>
				</div>
				<Button variant="outline" size="sm" onClick={() => window.piDesktop.app.openExternal("https://pi.dev/packages", true)}>
					<ExternalLink size={14} strokeWidth={1.8} className="mr-1" aria-hidden="true" />
					{t("config.extensionStoreOpenOfficial")}
				</Button>
			</div>
			{/* 搜索 + 类型 + 排序工具栏（一行 flex：搜索框占满剩余宽度，两个下拉固定宽度并排右侧） */}
			<div className="flex flex-wrap items-center gap-2.5">
				<StoreSearchBar
					ref={searchInputRef}
					value={query}
					onChange={setQuery}
					placeholder={t("config.extensionStoreSearchPlaceholder")}
					searching={loading}
					onKeyDown={(e) => {
						if (e.key === "Enter") submitSearch();
					}}
					onSearch={() => submitSearch(true)}
					className="min-w-0 flex-1"
				/>
				{/* 类型过滤（目录页 type 参数） */}
				<Select value={type || "all"} onValueChange={(v) => setType(v === "all" ? "" : v)}>
					<SelectTrigger size="sm" className="w-36 shrink-0" aria-label={t("config.extensionStoreType")}>
						<SelectValue placeholder={t("config.extensionStoreType")} />
					</SelectTrigger>
					<SelectContent>
						{TYPE_OPTIONS.map((opt) => (
							<SelectItem key={opt.value || "all"} value={opt.value || "all"}>
								{opt.value === "" ? t("config.extensionStoreTypeAll") : packageTypeLabel(opt.value)}
							</SelectItem>
						))}
					</SelectContent>
				</Select>
				{/* 排序（目录页 sort 参数） */}
				<Select value={sort} onValueChange={(v) => setSort(v as "downloads" | "recent")}>
					<SelectTrigger size="sm" className="w-32 shrink-0" aria-label={t("config.extensionStoreSort")}>
						<SelectValue placeholder={t("config.extensionStoreSort")} />
					</SelectTrigger>
					<SelectContent>
						<SelectItem value="downloads">{t("config.extensionStoreSortDownloads")}</SelectItem>
						<SelectItem value="recent">{t("config.extensionStoreSortRecent")}</SelectItem>
					</SelectContent>
				</Select>
			</div>

			{recentlyPublished.length > 0 && (
				<section className="pi-package-recommendations pi-package-recently-published" aria-label={t("config.extensionStoreRecentlyPublishedTitle")}>
					<div className="pi-package-recommendations-heading">
						<div>
							<h4>{t("config.extensionStoreRecentlyPublishedTitle")}</h4>
							<p>{t("config.extensionStoreRecentlyPublishedHint")}</p>
						</div>
					</div>
					<div className="pi-package-recommendations-grid">
						{recentlyPublished.slice(0, 8).map((item: PiPackageRecentItem) => {
							const installed = isInstalled(item);
							const installingThis = installing === item.installSource;
							const zhSummary = packageTranslation(item);
							return (
								<article className="pi-package-recommendation" key={item.name}>
									<span className="pi-package-recommendation-icon category-recent" aria-hidden="true">
										<Sparkles size={20} strokeWidth={1.8} />
									</span>
									<div className="pi-package-recommendation-body">
										<div className="pi-package-recommendation-title">
											<strong title={item.name}>{item.name}</strong>
											<span>{t("config.extensionStoreNewPackage")}</span>
											{installed && <span className="config-im-connected-badge">{t("config.installed")}</span>}
										</div>
										{isChinese && zhSummary && <p className="pi-package-recommendation-summary">{zhSummary}</p>}
										<p className="pi-package-recommendation-description">{isChinese && zhSummary ? `${t("config.extensionStoreEnglishDescription")}: ${item.description}` : item.description}</p>
										{translateButton(item)}
										<div className="pi-package-recommendation-actions">
											<span>{formatRecentPublishedLabel(item.publishedLabel, isChinese)}</span>
											<Button variant="default" size="sm" disabled={installed || installingThis || Boolean(installing) || packageBusy} onClick={() => void handleInstall(item)}>
												{installingThis ? (
													t("config.installing")
												) : installed ? (
													t("config.installed")
												) : (
													<>
														<Download size={13} className="mr-1" aria-hidden="true" />
														{t("config.install")}
													</>
												)}
											</Button>
										</div>
									</div>
								</article>
							);
						})}
					</div>
				</section>
			)}

			{featuredPackages.length > 0 && (
				<section className="pi-package-recommendations" aria-label={t("config.extensionStoreRecommendedTitle")}>
					<div className="pi-package-recommendations-heading">
						<div>
							<h4>{t("config.extensionStoreRecommendedTitle")}</h4>
							<p>{t("config.extensionStoreRecommendedHint")}</p>
						</div>
					</div>
					<div className="pi-package-recommendations-grid">
						{featuredPackages.map(({ item, category, icon: Icon }) => {
							const installed = isInstalled(item);
							const installingThis = installing === item.installSource;
							const zhSummary = packageTranslation(item);
							return (
								<article className="pi-package-recommendation" key={item.name}>
									<span className={`pi-package-recommendation-icon category-${category}`} aria-hidden="true">
										<Icon size={20} strokeWidth={1.8} />
									</span>
									<div className="pi-package-recommendation-body">
										<div className="pi-package-recommendation-title">
											<strong title={item.name}>{item.name}</strong>
											<span>{recommendationCategoryLabel(category)}</span>
											{["piagent-app-snapshot", "@injaneity/pi-computer-use"].includes(item.name) && <span>{capabilityWords.externalPlugin}</span>}
											{installed && <span className="config-im-connected-badge">{t("config.installed")}</span>}
										</div>
										{isChinese && zhSummary && <p className="pi-package-recommendation-summary">{zhSummary}</p>}
										<p className="pi-package-recommendation-description">{item.description}</p>
										{translateButton(item)}
										<div className="pi-package-recommendation-actions">
											<span>{t("config.extensionStorePiOfficial")}</span>
											<Button variant="default" size="sm" disabled={installed || installingThis || Boolean(installing) || packageBusy} onClick={() => void handleInstall(item)}>
												{installingThis ? (
													t("config.installing")
												) : installed ? (
													t("config.installed")
												) : (
													<>
														<Download size={13} className="mr-1" aria-hidden="true" />
														{t("config.install")}
													</>
												)}
											</Button>
										</div>
									</div>
								</article>
							);
						})}
					</div>
				</section>
			)}

			{error && <div className="mb-3.5 rounded-sm border border-danger/20 bg-danger-soft px-3.5 py-2.5 text-control leading-relaxed text-danger whitespace-pre-line">{error}</div>}

			{loading && !catalog && <div className="py-12 text-center text-control text-text-tertiary">{t("config.promptStoreSearching")}</div>}

			{catalog && !loading && catalog.items.length === 0 && <div className="py-12 text-center text-control text-text-tertiary">{t("config.extensionStoreNoResults")}</div>}

			{catalog && catalog.items.length > 0 && (
				<div className="prompt-store-results">
					<small className="prompt-store-result-count">{t("config.extensionStoreResultCount", { count: total })}</small>
					{catalog.items.map((item) => {
						const installed = isInstalled(item);
						const installingThis = installing === item.installSource;
						const PackageIcon = packageTypeIcon(item.types);
						const featured = FEATURED_PACKAGE_IDS.has(item.name);
						const translatedDescription = isChinese ? packageTranslation(item) : undefined;
						return (
							<article key={item.name} className="prompt-store-card">
								<span className={`grid size-10 shrink-0 place-items-center rounded-lg ${packageTypeColor(item.types)}`} aria-hidden="true">
									<PackageIcon size={19} strokeWidth={1.8} />
								</span>
								<div className="prompt-store-card-main">
									<strong className="prompt-store-card-title">
										{item.name}
										{featured && (
											<span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-700">
												<Star size={10} fill="currentColor" aria-hidden="true" />
												{t("config.extensionStoreFeatured")}
											</span>
										)}
										{installed && (
											<span className="config-im-connected-badge" style={{ marginLeft: 8 }}>
												{t("config.installed")}
											</span>
										)}
									</strong>
									{translatedDescription && <p className="prompt-store-card-desc">{translatedDescription}</p>}
									<p className={translatedDescription ? "text-[11px] leading-relaxed text-text-tertiary" : "prompt-store-card-desc"}>{translatedDescription ? `${t("config.extensionStoreEnglishDescription")}: ${item.description}` : item.description}</p>
									{translateButton(item)}
									<div className="prompt-store-card-meta">
										{item.author && (
											<span>
												{t("config.skillStoreAuthor")}: {item.author}
											</span>
										)}
										{item.downloadsPerMonth !== undefined && <span className="prompt-store-card-category">{formatDownloads(item.downloadsPerMonth)}/mo</span>}
										{item.publishedAt && <span>{formatPublishedAt(item.publishedAt)}</span>}
										{item.types.length > 0 && <span className="prompt-store-card-category">{item.types.map(packageTypeLabel).join(" · ")}</span>}
									</div>
								</div>
								<div className="prompt-store-card-actions">
									{/* 复制安装命令 */}
									<Button
										variant="ghost"
										size="icon-sm"
										className="size-7"
										title={t("common.copy")}
										onClick={(e) => {
											e.stopPropagation();
											handleCopy(item);
										}}
									>
										<Copy size={14} strokeWidth={1.8} />
									</Button>
									{/* 打开 pi.dev 详情页（系统浏览器） */}
									<Button
										variant="ghost"
										size="icon-sm"
										className="size-7"
										title={t("config.extensionStoreOpenPage")}
										onClick={(e) => {
											e.stopPropagation();
											handleOpenPage(item);
										}}
									>
										<ExternalLink size={14} strokeWidth={1.8} />
									</Button>
									{/* 安装 */}
									<Button
										variant="default"
										size="sm"
										onClick={(e) => {
											e.stopPropagation();
											void handleInstall(item);
										}}
										disabled={installed || installingThis || Boolean(installing) || packageBusy}
									>
										{installingThis ? (
											t("config.installing")
										) : installed ? (
											t("config.installed")
										) : (
											<>
												<Download size={14} strokeWidth={1.8} className="mr-1" aria-hidden="true" />
												{t("config.install")}
											</>
										)}
									</Button>
								</div>
							</article>
						);
					})}
				</div>
			)}

			{/* 分页：上一页 / 下一页 */}
			{catalog && lastPage > 1 && (
				<div className="mt-4 flex items-center justify-center gap-3">
					<Button variant="outline" size="sm" onClick={() => void load({ page: page - 1 })} disabled={loading || page <= 1}>
						<ArrowLeft size={14} strokeWidth={1.8} className="mr-1" aria-hidden="true" />
						{t("config.extensionStorePrevPage")}
					</Button>
					<span className="text-caption text-muted-foreground">{t("config.extensionStorePage", { page, lastPage })}</span>
					<Button variant="outline" size="sm" onClick={() => void load({ page: page + 1 })} disabled={loading || page >= lastPage}>
						{t("config.extensionStoreNextPage")}
						<ArrowRight size={14} strokeWidth={1.8} className="ml-1" aria-hidden="true" />
					</Button>
				</div>
			)}
		</div>
	);
}
