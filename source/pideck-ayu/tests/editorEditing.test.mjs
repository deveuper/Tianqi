import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const draftModule = "src/renderer/src/utils/fileEditorDrafts.ts";
const { FileEditorDrafts, fileEditorDraftKey } = loadTsCommonJs(draftModule, { globals: { Error } });

test("FileDiffViewer: view mode is editable, diff mode is read-only render", () => {
	const viewer = readFileSync("src/renderer/src/components/app/FileDiffViewer.tsx", "utf8");
	// view 模式：CodeMirror 编辑器可编辑（readOnly=false），源码即编辑，无独立编辑按钮
	assert.match(viewer, /<CodeMirrorEditor/);
	assert.match(viewer, /readOnly=\{!props\.saveContent\}/);
	// diff 模式：只读差异对比视图（CodeDiffView），不再有编辑态切换/编辑按钮
	assert.match(viewer, /<CodeDiffView/);
	assert.doesNotMatch(viewer, /Edit3/);
	assert.doesNotMatch(viewer, /PencilOff/);
	assert.doesNotMatch(viewer, /setReadOnly/);
	// markdown/html/svg 打开默认预览模式，点「源码」切换才进入编辑态；tab 切换同样重置为默认预览
	assert.match(viewer, /const defaultPreview = !isDiffMode && \(isMarkdown \|\| isHtml \|\| isSvg\)/);
	assert.match(viewer, /useState\(defaultPreview\)/);
	assert.match(viewer, /setPreview\(defaultPreview && !fileEditorDraftNeedsSave\(retained\)\)/);
});

test("auto-save writes only the latest draft after the viewer leaves", async (context) => {
	context.mock.timers.enable({ apis: ["setTimeout"] });
	const { FileEditorDrafts: DraftsWithMockedTimers } = loadTsCommonJs(draftModule);
	const drafts = new DraftsWithMockedTimers();
	const written = [];
	const save = async (content) => written.push(content);
	const unsubscribe = drafts.subscribe("first", () => {});
	drafts.edit("first", "disk", "draft", save);
	context.mock.timers.tick(400);
	drafts.edit("first", "disk", "latest", save);
	unsubscribe();
	context.mock.timers.tick(499);
	assert.deepEqual(written, []);
	assert.equal(drafts.get("first").content, "latest");
	context.mock.timers.tick(1);
	await Promise.resolve();
	assert.deepEqual(written, ["latest"]);
	assert.equal(await drafts.save("first"), true);
	assert.equal(drafts.get("first"), undefined);
});

test("a late write never replaces more recent text or overtakes its save", async () => {
	const drafts = new FileEditorDrafts();
	const finish = [];
	const written = [];
	const write = (content) =>
		new Promise((resolve) => {
			written.push(content);
			finish.push(resolve);
		});
	const detach = drafts.subscribe("file", () => {});
	drafts.edit("file", "on disk", "first", write);
	const saving = drafts.save("file");
	await Promise.resolve();
	detach();
	drafts.edit("file", "on disk", "final", write);
	const reattach = drafts.subscribe("file", () => {});
	const retry = drafts.save("file");
	assert.deepEqual(written, ["first"]);
	finish.shift()();
	await new Promise(setImmediate);
	assert.equal(drafts.get("file").content, "final");
	assert.equal(drafts.get("file").savedContent, "first");
	assert.deepEqual(written, ["first", "final"]);
	finish.shift()();
	assert.deepEqual(await Promise.all([saving, retry]), [true, true]);
	assert.equal(drafts.get("file").savedContent, "final");
	reattach();
});

test("failed detached drafts survive across files and keep their baseline until a successful retry", async () => {
	const drafts = new FileEditorDrafts();
	const scope = { projectId: "first", sessionId: "session", folderPath: "F:/one" };
	const first = fileEditorDraftKey("F:/shared/test.txt", scope);
	const second = fileEditorDraftKey("F:/shared/test.txt", { ...scope, projectId: "second" });
	const otherFolder = fileEditorDraftKey("F:/shared/test.txt", { ...scope, folderPath: "F:/two" });
	assert.equal(new Set([first, second, otherFolder]).size, 3);
	let fail = true;
	const written = [];
	drafts.edit(first, "baseline", "retained", async (text) => {
		if (fail) throw new Error("access denied");
		written.push([first, text]);
	});
	drafts.edit(second, "baseline", "distinct", async (text) => written.push([second, text]));
	assert.equal(await drafts.saveAll(), false);
	assert.deepEqual({ ...drafts.get(first) }, { content: "retained", savedContent: "baseline", saving: false, error: "access denied" });
	assert.equal(drafts.get(second), undefined);
	assert.deepEqual(written, [[second, "distinct"]]);
	fail = false;
	assert.equal(await drafts.save(first), true);
	assert.deepEqual(written, [
		[second, "distinct"],
		[first, "retained"],
	]);
	assert.equal(drafts.get(first), undefined);
});

test("reload can pause a dirty draft and clears it only after a confirmed read", async () => {
	const drafts = new FileEditorDrafts();
	drafts.edit("file", "disk", "unsaved", async () => assert.fail("Reload should pause the write"));
	drafts.pause("file");
	assert.equal(await drafts.saveAll(), false);
	drafts.resume("file", false);
	assert.equal(drafts.get("file").content, "unsaved");
	drafts.acceptDisk("file");
	assert.equal(drafts.get("file"), undefined);
});

test("editors bind Ctrl+/ comment toggle and JSON lint", () => {
	const editor = readFileSync("src/renderer/src/components/app/CodeMirrorEditor.tsx", "utf8");
	// Ctrl+/ 注释/取消注释（@codemirror/commands 的 toggleComment）
	assert.match(editor, /import \{[^}]*toggleComment/);
	assert.match(editor, /Mod-\//);
	// JSON 语法错误即时提示（lintGutter + jsonParseLinter，仅 json/jsonc）
	assert.match(editor, /lintGutter\(\), linter\(jsonParseLinter\(\)\)/);
	assert.match(editor, /resolvedLanguage\.language\.name === "json"/);
});

test("FileDiffViewer: markdown preview reuses .markdown-body + markdown-preview-chrome, no parallel legacy classes", () => {
	const viewer = readFileSync("src/renderer/src/components/app/FileDiffViewer.tsx", "utf8");
	const surfaces = readFileSync("src/renderer/src/styles/surfaces.css", "utf8");
	const tailwind = readFileSync("src/renderer/src/styles/tailwind.css", "utf8");
	// 预览容器挂 markdown-body（与会话正文同一排版体系）+ markdown-preview-chrome（预览增量）
	assert.match(viewer, /markdown-body markdown-preview-chrome/);
	// 预览专属增量注册在 tailwind.css 的 @utility（新架构），不允许回落到 legacy surfaces.css 手写类
	assert.match(tailwind, /@utility markdown-preview-chrome/);
	assert.doesNotMatch(surfaces, /\.file-diff-preview/);
	// HTML 预览 iframe 改用 Tailwind 类，不再依赖 legacy 类
	assert.doesNotMatch(viewer, /className="file-diff-preview"/);
});

test("FileDiffViewer: image/PDF get inline preview via base64 Blob URL", () => {
	const viewer = readFileSync("src/renderer/src/components/app/FileDiffViewer.tsx", "utf8");
	const textFile = readFileSync("src/renderer/src/utils/isTextFile.ts", "utf8");
	const reader = readFileSync("src/renderer/src/utils/readFileViewerDocument.ts", "utf8");
	const ipc = readFileSync("src/main/ipc/filesIpc.ts", "utf8");
	// 判定函数：图片/PDF 从二进制集合中单独识别
	assert.match(textFile, /export function isImageFile/);
	assert.match(textFile, /export function isPdfFile/);
	assert.match(textFile, /IMAGE_EXTENSIONS = new Set/);
	// view 模式图片/PDF 走二进制预览分支；diff 模式维持不支持提示
	assert.match(reader, /!diff && \(isImageFile\(filePath\) \|\| isPdfFile\(filePath\)\)/);
	// 不用 file:// 直链：dev 模式 http 页面加载 file:// 子资源会被 Chromium webSecurity 拦截
	// （"Not allowed to load local resource"）；改为主进程读 base64 → Blob URL
	assert.doesNotMatch(viewer, /file:\/\/\//);
	assert.match(reader, /readBase64\(filePath, maxBytes, fileAccessScope\)/);
	assert.match(viewer, /URL\.createObjectURL/);
	assert.match(viewer, /URL\.revokeObjectURL/);
	assert.match(viewer, /mimeFromImageExt/);
	assert.match(viewer, /className="file-diff-media-preview"/);
	assert.match(viewer, /className="file-diff-pdf-preview"/);
	assert.match(viewer, /editor\.pdfPreview/);
	// 主进程 handler：读文件转 base64，ENOENT 返回空串（渲染层走「不支持」提示）
	assert.match(ipc, /filesReadBase64/);
	assert.match(ipc, /buffer\.toString\("base64"\)/);
	assert.match(ipc, /code === "ENOENT"/);
});

test("FileDiffViewer: SVG preview via content data URL, media fills the pane", () => {
	const viewer = readFileSync("src/renderer/src/components/app/FileDiffViewer.tsx", "utf8");
	const css = readFileSync("src/renderer/src/styles/surfaces.css", "utf8");
	// SVG 是文本（可编辑），预览按钮与 md/html 同待遇；预览渲染为 data URL 图片
	assert.match(viewer, /const isSvg = ext === "svg"/);
	assert.match(viewer, /\(isMarkdown \|\| isHtml \|\| isSvg\) && !isDiffMode/);
	assert.match(viewer, /data:image\/svg\+xml;charset=utf-8/);
	assert.match(viewer, /encodeURIComponent\(content\)/);
	// 图片占满预览区：width/height 100% + contain（小图放大、大图缩小、不变形）
	assert.match(css, /\.file-diff-media-preview img \{\n\s*\/\* 占满预览区/);
	assert.match(css, /width: 100%;\n\s*height: 100%;\n\s*object-fit: contain;/);
});
