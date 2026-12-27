import type { ProjectFileAccessScope } from "../../../../shared/types";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAtomValue } from "jotai";
import { t } from "../../i18n";
import { ArrowLeft, Maximize, Minimize2, Rows2, SquareSplitHorizontal, X, Eye, FileCode, RefreshCw } from "lucide-react";
import { Button } from "../ui-shadcn/button";
import { ConfirmDialog } from "../ui-shadcn/ConfirmDialog";
import { cn } from "../../lib/utils";
import { MarkdownStream } from "../session/MarkdownStream";
import { markdownUrlTransform } from "../session/MarkdownLinkCore";
import { UNTRUSTED_MARKDOWN_REHYPE_PLUGINS } from "../session/markdownSanitize";
import rehypeKatex from "rehype-katex";
import { remarkGfmNoSingleTilde } from "../../utils/markdownPlugins";
import { CodeMirrorEditor } from "./CodeMirrorEditor";
// CodeDiffView 静态链上挂着 @pierre/diffs + shiki（WASM 重库），懒加载后这些模块
// 移出首屏初始 chunk（约 -500KB 解析量），仅在用户打开 diff 时才拉取。
const CodeDiffView = lazy(() => import("./CodeDiffView").then((m) => ({ default: m.CodeDiffView })));
import { formatFilePathRef } from "../session/composer/chips";

import { isBinaryExtension, isImageFile, isPdfFile } from "../../utils/isTextFile";
import { readFileViewerDocument } from "../../utils/readFileViewerDocument";
import { fileEditorDraftsAtom } from "../../atoms/file-editor-drafts";
import { fileEditorDraftKey, fileEditorDraftNeedsSave } from "../../utils/fileEditorDrafts";

type ViewMode = "view" | "diff";
// KaTeX generates trusted markup after untrusted file HTML has been sanitized.
const FILE_PREVIEW_REHYPE_PLUGINS = [...UNTRUSTED_MARKDOWN_REHYPE_PLUGINS, rehypeKatex];

/** 把主进程的大文件错误码还原为用户可读文案，其它错误保留原始诊断。 */
function fileLoadErrorMessage(error: unknown): string {
	const raw = error instanceof Error ? error.message : String(error);
	const match = /FILE_TOO_LARGE:(\d+):(\d+)/.exec(raw);
	if (!match) return raw;
	const size = Number(match[1]);
	const limit = Number(match[2]);
	return t("editor.fileTooLarge", {
		size: (size / 1024 / 1024).toFixed(1),
		max: (limit / 1024 / 1024).toFixed(0),
	});
}

export function FileDiffViewer(props: {
	filePath: string;
	mode?: ViewMode;
	/** 展示模式：drawer=窄抽屉；split/maximize=中间栏宿主；modal=遗留全屏弹层 */
	displayMode?: "modal" | "drawer" | "split" | "maximize";
	/** 在分屏 / 占满中间栏之间切换（中间栏宿主）；遗留 drawer↔modal 也走此回调 */
	onToggleMode?: () => void;
	/** 返回按钮回调（侧栏模式时提供，点击返回上一面板） */
	onBack?: () => void;
	onClose: () => void;
	/** 多 tab 支持：全部 tab 列表（≥1 时顶栏始终展示，与 VS Code 一致） */
	tabs?: { id: string; filePath: string; label?: string; preview?: boolean }[];
	/** 当前活跃 tab ID */
	activeTabId?: string | null;
	/** 切换到指定 tab */
	onSelectTab?: (id: string) => void;
	/** 关闭指定 tab */
	onCloseTab?: (id: string) => void;
	/** 双击预览 Tab → 常驻 */
	onPromotePreviewTab?: (id: string) => void;
	readContent: (path: string, maxBytes?: number, scope?: ProjectFileAccessScope) => Promise<string>;
	/** 项目文件读取授权；存在时 read/stat/base64 都由主进程限制到该项目根。 */
	fileAccessScope?: ProjectFileAccessScope;
	/** 从会话消息 meta 中提取的工具执行前原始内容，优先于 Git HEAD。 */
	originalContent?: string;
	/** Session-recorded modified content, preferred over disk read for historical sessions. */
	modifiedContent?: string;
	/** 读取文件的 Git HEAD 原始内容，供差异模式左侧基准列使用。 */
	readOriginalContent?: (path: string) => Promise<string>;
	saveContent?: (path: string, content: string, scope?: ProjectFileAccessScope, saved?: string) => Promise<void>;
	/** HTML 文件点击预览时，切换到内置浏览器面板预览。 */
	onPreviewHtml?: (filePath: string) => void;
	theme?: "light" | "dark";
	/** 单个文件超过此大小（MB）时不加载编辑器。默认 5MB。 */
	maxFileSizeMB?: number;
	/** 打开文件后滚动定位的目标行（1 起，来自 `path:line` 链接位置标记）。 */
	initialLine?: number;
	/**
	 * Tab 已上收到 SessionTabsBar 时为 true：不再渲染内容区内嵌 Tab 栏/重复文件名，
	 * 只保留右侧动作钮（预览/分屏/关闭）。
	 */
	chromeTabsExternal?: boolean;
}) {
	const maxFileSize = (props.maxFileSizeMB ?? 5) * 1024 * 1024;
	const [diskContent, setDiskContent] = useState("");
	// 差异模式左侧展示的原始内容：优先使用会话缓存（originalContent），
	// 没有则从 Git HEAD 读取。新增/未跟踪文件为空字符串。
	const [original, setOriginal] = useState("");
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [sideBySide, setSideBySide] = useState(props.displayMode !== "drawer");
	// diff 模式为只读对比视图（第三方渲染库），无需编辑态切换
	const [reloadVersion, setReloadVersion] = useState(0);
	const [confirmReload, setConfirmReload] = useState(false);
	const [actionError, setActionError] = useState<string | null>(null);
	const reloadPhase = useRef<"idle" | "confirming" | "reading">("idle");
	const hasDocument = useRef(false);
	// 二进制预览（图片/PDF）的 Blob URL：切换文件/卸载时 revoke，防止内存泄漏
	const [mediaUrl, setMediaUrl] = useState<string | null>(null);
	const mediaUrlRef = useRef<string | null>(null);

	const isDiffMode = props.mode === "diff";
	const fileName = props.filePath.split(/[/\\]/).pop() ?? props.filePath;
	const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
	const isMarkdown = ext === "md" || ext === "mdx";
	const isHtml = ext === "html" || ext === "htm";
	// SVG 是文本（可编辑），预览时用内容渲染为 data URL 图片（CSP img-src 已允许 data:）
	const isSvg = ext === "svg";
	// 图片/PDF 走内置预览（view 模式）：二进制内容不可文本读取，跳过编辑器直接渲染。
	const isImage = isImageFile(props.filePath);
	const isPdf = isPdfFile(props.filePath);
	const isBinary = isBinaryExtension(props.filePath);
	const canReload = !isDiffMode && props.modifiedContent === undefined && (!isBinary || isImage || isPdf);
	// 默认预览模式：markdown/html/svg 打开直接渲染预览（干净阅读），
	// 点「源码」切换按钮才进入源码模式；源码模式即编辑模式，不再需要独立的编辑按钮。
	const defaultPreview = !isDiffMode && (isMarkdown || isHtml || isSvg);
	const [preview, setPreview] = useState(defaultPreview);

	const drafts = useAtomValue(fileEditorDraftsAtom);
	const draftKey = props.saveContent && !isDiffMode && !isBinary && props.modifiedContent === undefined ? fileEditorDraftKey(props.filePath, props.fileAccessScope) : null;
	const subscribeDraft = useCallback((listener: () => void) => (draftKey ? drafts.subscribe(draftKey, listener) : () => undefined), [draftKey, drafts]);
	const readDraft = useCallback(() => (draftKey ? drafts.get(draftKey) : undefined), [draftKey, drafts]);
	const draft = useSyncExternalStore(subscribeDraft, readDraft);
	const content = draft?.content ?? diskContent;
	const dirty = fileEditorDraftNeedsSave(draft);
	const saving = draft?.saving ?? false;
	const saveGenerationRef = useRef(0);

	useLayoutEffect(() => {
		// A tab or workspace change invalidates all outstanding UI actions, including
		// reads for the same path authorized through a different session or folder.
		++saveGenerationRef.current;
		reloadPhase.current = "idle";
		hasDocument.current = false;
		setConfirmReload(false);
		setError(null);
		setActionError(null);
		const retained = readDraft();
		setPreview(defaultPreview && !fileEditorDraftNeedsSave(retained));
		revokeMediaUrl();
		setMediaUrl(null);
		return () => {
			++saveGenerationRef.current;
			if (draftKey && reloadPhase.current !== "idle") drafts.resume(draftKey, reloadPhase.current === "confirming");
			revokeMediaUrl();
		};
	}, [props.activeTabId, props.filePath, props.originalContent, props.modifiedContent, props.fileAccessScope?.projectId, props.fileAccessScope?.sessionId, props.fileAccessScope?.folderPath, draftKey, drafts, readDraft, defaultPreview]);

	useLayoutEffect(() => {
		const retained = readDraft();
		if ((retained?.saving || fileEditorDraftNeedsSave(retained)) && reloadPhase.current !== "reading") {
			hasDocument.current = true;
			setLoading(false);
			return;
		}
		let cancelled = false;
		async function load() {
			setLoading(true);
			try {
				const result = await readFileViewerDocument(props, maxFileSize, window.piDesktop?.files);
				if (cancelled) return;
				if (result.kind === "media") {
					const mime = isPdf ? "application/pdf" : mimeFromImageExt(ext);
					const bytes = Uint8Array.from(atob(result.base64), (char) => char.charCodeAt(0));
					const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
					revokeMediaUrl();
					mediaUrlRef.current = url;
					setMediaUrl(url);
				} else {
					setDiskContent(result.content);
					setOriginal(result.original);
					const current = readDraft();
					if (draftKey && (reloadPhase.current === "reading" || current === retained)) drafts.acceptDisk(draftKey);
				}
				hasDocument.current = true;
				setError(null);
				setActionError(null);
			} catch (e) {
				if (cancelled) return;
				// Keep the last document and any unsaved edits available for a retry.
				const message = fileLoadErrorMessage(e);
				if (hasDocument.current) setActionError(t("editor.reloadFailed", { message }));
				else setError(message);
			} finally {
				if (!cancelled) {
					if (draftKey && reloadPhase.current === "reading") drafts.resume(draftKey, false);
					reloadPhase.current = "idle";
					setLoading(false);
				}
			}
		}
		void load();
		return () => {
			cancelled = true;
		};
	}, [props.filePath, props.activeTabId, props.originalContent, props.modifiedContent, props.fileAccessScope?.projectId, props.fileAccessScope?.sessionId, props.fileAccessScope?.folderPath, isDiffMode, maxFileSize, reloadVersion, readDraft, draftKey, drafts]);

	// 释放媒体预览 Blob URL（组件内声明：依赖 mediaUrlRef）
	function revokeMediaUrl() {
		if (mediaUrlRef.current) {
			URL.revokeObjectURL(mediaUrlRef.current);
			mediaUrlRef.current = null;
		}
	}

	const saveNow = useCallback(() => (draftKey ? drafts.save(draftKey) : Promise.resolve(true)), [draftKey, drafts]);

	async function closeAfterSave(close: () => void) {
		const generation = saveGenerationRef.current;
		if (draftKey && !(await saveNow())) return;
		if (generation === saveGenerationRef.current) close();
	}

	function handleClose() {
		void closeAfterSave(props.onClose);
	}

	function readFromDisk() {
		reloadPhase.current = "reading";
		setConfirmReload(false);
		setLoading(true);
		setReloadVersion((current) => current + 1);
	}

	function requestReload() {
		const current = readDraft();
		if (!canReload || loading || reloadPhase.current !== "idle" || current?.saving) return;
		if (draftKey && fileEditorDraftNeedsSave(current)) {
			drafts.pause(draftKey);
			reloadPhase.current = "confirming";
			setConfirmReload(true);
		} else {
			readFromDisk();
		}
	}

	function cancelReload() {
		if (reloadPhase.current !== "confirming") return;
		reloadPhase.current = "idle";
		setConfirmReload(false);
		if (draftKey) drafts.resume(draftKey, true);
	}

	// Ctrl+S / Cmd+S：立即保存（取消挂起的自动保存，避免重复写盘）。
	// 仅 view 模式生效：diff 是只读对比，不存在保存。
	const handleKeyDown = useCallback(
		(e: KeyboardEvent) => {
			if ((e.ctrlKey || e.metaKey) && e.key === "s") {
				e.preventDefault();
				void saveNow();
			}
		},
		[saveNow],
	);

	useEffect(() => {
		if (!isDiffMode) {
			window.addEventListener("keydown", handleKeyDown);
			return () => window.removeEventListener("keydown", handleKeyDown);
		}
	}, [isDiffMode, handleKeyDown]);

	const handleEditorChange = useCallback(
		(value: string) => {
			const writeContent = props.saveContent;
			if (!draftKey || !writeContent || reloadPhase.current !== "idle") return;
			setActionError(null);
			drafts.edit(draftKey, diskContent, value, (latest, saved) => writeContent(props.filePath, latest, props.fileAccessScope, saved));
		},
		[drafts, draftKey, diskContent, props.saveContent, props.filePath, props.fileAccessScope],
	);

	// 编辑器选中文本 → 右键「引用选中内容」：以 pi 的 read 语法 @path:start-end 派发到输入框。
	// 与文件树右键 onAttach 共用同一追加语义（composer-attach-refs 由 App 监听后插入 draft）。
	const handleAttachSelection = useCallback(
		(startLine: number, endLine: number) => {
			const range = startLine === endLine ? String(startLine) : `${startLine}-${endLine}`;
			const ref = `${formatFilePathRef(props.filePath)}:${range}`;
			window.dispatchEvent(new CustomEvent("composer-attach-refs", { detail: { refs: [ref] } }));
		},
		[props.filePath],
	);

	const language = ext;

	const displayMode = props.displayMode ?? "drawer";
	const isWorkbenchPane = displayMode === "split" || displayMode === "maximize";
	const showInlineTabs = !props.chromeTabsExternal && Boolean(props.tabs && props.tabs.length > 0);
	const headerContent = (
		<>
			{showInlineTabs && props.tabs && (
				<div className="file-diff-tab-bar" role="tablist">
					{props.tabs.map((tab) => {
						const tabLabel = tab.label ?? tab.filePath.split(/[/\\]/).pop() ?? tab.filePath;
						const showDirty = tab.id === props.activeTabId && dirty ? t("editor.unsavedMarker") : "";
						return (
							<div
								key={tab.id}
								role="tab"
								aria-selected={tab.id === props.activeTabId}
								data-close-scope="inline-editor-tab"
								className={cn("file-diff-tab", tab.id === props.activeTabId && "active", tab.preview && "italic text-muted-foreground")}
								onClick={() => props.onSelectTab?.(tab.id)}
								onDoubleClick={() => props.onPromotePreviewTab?.(tab.id)}
								onKeyDown={(e) => {
									if (e.key === "Enter" || e.key === " ") {
										e.preventDefault();
										props.onSelectTab?.(tab.id);
									}
								}}
								title={tab.label ?? tab.filePath}
								tabIndex={0}
							>
								<span>
									{tabLabel}
									{showDirty}
								</span>
								<button
									type="button"
									className="file-diff-tab-close"
									data-close-action
									onClick={(e) => {
										e.stopPropagation();
										const close = () => props.onCloseTab?.(tab.id);
										if (tab.id === props.activeTabId) void closeAfterSave(close);
										else close();
									}}
									aria-label={t("common.close")}
								>
									<X size={11} />
								</button>
							</div>
						);
					})}
				</div>
			)}
			<div className="file-diff-header">
				{props.onBack && displayMode === "drawer" && (
					<Button variant="ghost" size="icon-sm" onClick={props.onBack} title={t("common.back")} aria-label={t("common.back")}>
						<ArrowLeft size={18} />
					</Button>
				)}
				{/* Tab 栏负责切换；操作区同时显示当前文件名，避免用户只看到一排无语义的动作钮。 */}
				<span className="file-diff-title min-w-0 flex-1 truncate" title={props.filePath}>
					{fileName}
					{dirty && t("editor.unsavedMarker")}
				</span>
				<div className="file-diff-header-actions">
					{canReload && (
						<Button variant="ghost" size="icon-sm" aria-label={t("editor.reloadFromDisk")} title={t("editor.reloadFromDisk")} disabled={loading || saving} onClick={requestReload}>
							<RefreshCw size={15} aria-hidden="true" className={loading ? "animate-pideck-spin" : undefined} />
						</Button>
					)}
					{(isMarkdown || isHtml || isSvg) && !isDiffMode && !loading && !error && (
						<Button
							variant="ghost"
							size="icon-sm"
							title={preview ? t("editor.source") : t("editor.preview")}
							onClick={() => {
								if (isHtml && props.onPreviewHtml) {
									props.onPreviewHtml(props.filePath);
								} else {
									setPreview(!preview);
								}
							}}
						>
							{preview ? <FileCode size={15} /> : <Eye size={15} />}
						</Button>
					)}
					{isDiffMode && !loading && !error && displayMode !== "drawer" && (
						<Button variant="ghost" size="icon-sm" title={sideBySide ? t("app.showSingle") : t("app.showSplit")} onClick={() => setSideBySide(!sideBySide)}>
							{/* 图标随模式变化：分栏时显示「单栏」图标（点击合并），单栏时显示「分栏」图标（点击分栏），
							   与 title 的目标状态一致，两种模式按钮一眼可辨 */}
							{sideBySide ? <Rows2 size={15} /> : <SquareSplitHorizontal size={15} />}
						</Button>
					)}
					{/* 编辑/退出编辑按钮已移除：diff 为只读对比（第三方渲染库），
					   view 模式源码即编辑（切到源码即可改），均无需独立的编辑按钮。 */}
					{props.onToggleMode && (
						<Button variant="ghost" size="icon-sm" title={isWorkbenchPane ? (displayMode === "maximize" ? t("app.restoreSplit") : t("app.maximizeInWorkbench")) : displayMode === "modal" ? t("app.minimizeToDrawer") : t("app.expandToModal")} onClick={props.onToggleMode}>
							{(isWorkbenchPane ? displayMode === "maximize" : displayMode === "modal") ? <Minimize2 size={15} /> : <Maximize size={15} />}
						</Button>
					)}
					{/* 关闭按钮：无论 Tab 是否上收总栏都保留，保证 DIFF/文件预览右上角
					   始终有关闭入口（Tab 栏小叉在窄栏下不易点中）。 */}
					<Button variant="ghost" size="icon-sm" data-close-action onClick={handleClose} aria-label={t("common.close")} title={t("common.close")}>
						<X size={15} />
					</Button>
				</div>
			</div>
			{confirmReload && <ConfirmDialog title={t("editor.reloadConfirmTitle")} message={t("editor.reloadConfirmMessage", { file: fileName })} confirmLabel={t("editor.reloadDiscard")} danger onCancel={cancelReload} onConfirm={readFromDisk} />}
			{(actionError || draft?.error) && (
				<div role="alert" className="flex shrink-0 items-center justify-between gap-2 px-3 py-2 text-caption text-destructive">
					{actionError ?? (draft?.error?.includes("EDITOR_DISK_CONFLICT") ? t("editor.diskConflict") : draft?.error)}
					{draft?.error && (
						<Button variant="ghost" size="sm" disabled={saving} onClick={() => void saveNow()}>
							{t("common.retry")}
						</Button>
					)}
				</div>
			)}
			<div className="file-diff-body">
				{loading && <div className="file-diff-loading">{t("common.loading")}</div>}
				{error && <div className="file-diff-error">{error}</div>}
				{!loading && !error && (
					<>
						{/* 图片预览：Blob URL（base64 经主进程读取，dev/prod 一致） */}
						{!isDiffMode && isImage && mediaUrl && (
							<div className="file-diff-media-preview">
								<img src={mediaUrl} alt={fileName} />
							</div>
						)}
						{/* PDF 预览：Blob URL + Chromium 内置 PDF viewer */}
						{!isDiffMode && isPdf && mediaUrl && <iframe className="file-diff-pdf-preview" src={mediaUrl} title={t("editor.pdfPreview")} referrerPolicy="no-referrer" />}
						{/* SVG 预览：文本内容直接编码为 data URL（无 Blob 生命周期管理） */}
						{!isDiffMode && preview && isSvg && (
							<div className="file-diff-media-preview">
								<img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(content)}`} alt={fileName} />
							</div>
						)}
						{/* Markdown 预览：仅 view 模式且 preview 启用（静态渲染，与会话正文同一 Streamdown 引擎）。
						   排版复用会话正文的 .markdown-body 体系，预览专属增量（阅读宽度/任务列表/kbd 等）
						   由 markdown-preview-chrome utility 提供（tailwind.css @utility，不再自建 parallel 样式）。 */}
						{!isDiffMode && preview && isMarkdown && (
							<div className="markdown-body markdown-preview-chrome h-full overflow-y-auto px-6 py-6 text-body text-text-primary font-sans">
								<MarkdownStream text={content} onOpenExternal={() => undefined} remarkPlugins={[remarkGfmNoSingleTilde]} rehypePlugins={FILE_PREVIEW_REHYPE_PLUGINS} urlTransform={markdownUrlTransform} />
							</div>
						)}
						{!isDiffMode && preview && isHtml && <HtmlPreview content={content} />}
						{/* view 模式、非预览：常规编辑器（CodeMirror 6） */}
						{!isDiffMode && !isBinary && !preview && (
							<div style={{ height: "100%", flexDirection: "column" }}>
								<CodeMirrorEditor value={content} language={language} readOnly={!props.saveContent} initialLine={props.initialLine} onChange={handleEditorChange} onAttachSelection={handleAttachSelection} />
							</div>
						)}
						{/* diff 模式：只读差异对比（分栏 / 单栏由 sideBySide 切换），
						   与编辑器不同时渲染，key 切换强制重建避免状态串台 */}
						{isDiffMode && (
							<div style={{ height: "100%", flexDirection: "column" }}>
								{/* lazy 边界：首次进入 diff 需要拉取 @pierre/diffs + shiki chunk，期间显示轻量占位 */}
								<Suspense
									fallback={
										<div
											style={{
												height: "100%",
												display: "grid",
												placeItems: "center",
											}}
											className="text-caption text-foreground/50"
										>
											{t("common.loading")}
										</div>
									}
								>
									<CodeDiffView key={sideBySide ? "split" : "unified"} oldContent={original} newContent={content} filePath={props.filePath} viewMode={sideBySide ? "split" : "unified"} theme={props.theme} />
								</Suspense>
							</div>
						)}
					</>
				)}
			</div>
		</>
	);

	if (displayMode === "modal") {
		return (
			<div className="modal-backdrop" data-close-scope="editor" data-close-id={props.activeTabId} onClick={isDiffMode ? handleClose : undefined}>
				<div className="file-diff-modal" onClick={(e) => e.stopPropagation()}>
					{headerContent}
				</div>
			</div>
		);
	}

	return (
		<div className="file-diff-viewer" data-close-scope="editor" data-close-id={props.activeTabId}>
			{headerContent}
		</div>
	);
}

/**
 * HTML previews intentionally use an opaque-origin iframe. This restores the
 * dev preview interaction without giving project HTML the renderer's origin,
 * Electron bridge, popups, or file-system navigation privileges.
 */
/** 图片扩展名 → MIME（Blob 类型；Chromium 按内容解码，类型仅作提示） */
function mimeFromImageExt(ext: string): string {
	const map: Record<string, string> = {
		png: "image/png",
		jpg: "image/jpeg",
		jpeg: "image/jpeg",
		gif: "image/gif",
		webp: "image/webp",
		bmp: "image/bmp",
		ico: "image/x-icon",
	};
	return map[ext] ?? "application/octet-stream";
}

function HtmlPreview({ content }: { content: string }) {
	return <iframe className="h-full w-full border-0 bg-[var(--color-bg-panel)]" srcDoc={content} title={t("editor.htmlPreview")} sandbox="allow-scripts allow-forms" referrerPolicy="no-referrer" style={{ width: "100%", height: "100%", border: "none" }} />;
}
