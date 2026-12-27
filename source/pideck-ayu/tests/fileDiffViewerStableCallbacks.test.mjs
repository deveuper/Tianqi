import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const app = readFileSync("src/renderer/src/hooks/useFileEditor.ts", "utf8");
const viewer = readFileSync("src/renderer/src/components/app/FileDiffViewer.tsx", "utf8");

test("file viewer IO callbacks are stable across App re-renders", () => {
	assert.match(app, /const readEditorFileContent = useCallback/);
	assert.match(app, /const readEditorOriginalContent = useCallback/);
	assert.match(app, /const saveEditorFileContent = useCallback/);
	assert.match(app, /readFileContent/);
	assert.match(app, /readGitOriginalContent/);
	assert.match(app, /writeFileContent/);
	assert.doesNotMatch(app, /readContent=\{\(path\) => api\.files\.readContent\(path\)\}/);
	assert.doesNotMatch(app, /readOriginalContent=\{\(path\) => api\.git\.originalContent\(path\)\}/);
	assert.doesNotMatch(app, /saveContent=\{\(path, content\) => api\.files\.writeContent\(path, content\)\}/);
});

const { readFileViewerDocument } = loadTsCommonJs("src/renderer/src/utils/readFileViewerDocument.ts", { stubs: { "../i18n": { t: (key) => key } } });
const scope = { projectId: "project", sessionId: "historical-session", folderPath: "F:/project/reference" };

test("opening and refreshing carry the same workspace and size bound for text and media", async () => {
	const read = [];
	const input = {
		filePath: "F:/project/reference/note.md",
		fileAccessScope: scope,
		readContent: async (...args) => {
			read.push(args);
			return "";
		},
	};
	const files = {
		pathsExist: async (paths, authority) => {
			assert.deepEqual([...paths], [input.filePath]);
			assert.equal(authority, scope);
			return [true];
		},
		readBase64: async (...args) => {
			read.push(args);
			return "UE5H";
		},
	};
	assert.equal((await readFileViewerDocument(input, 83, files)).content, "");
	const media = { ...input, filePath: "F:/project/reference/image.png" };
	assert.equal((await readFileViewerDocument(media, 83, files)).base64, "UE5H");
	assert.deepEqual(read, [
		[input.filePath, 83, scope],
		[media.filePath, 83, scope],
	]);
});

test("a failed or denied read never replaces the document with an empty draft", async () => {
	const input = { filePath: "F:/missing.md", fileAccessScope: scope, readContent: async () => "" };
	await assert.rejects(readFileViewerDocument(input, 80, { pathsExist: async () => [false] }), /editor.fileNotFound/);
	await assert.rejects(
		readFileViewerDocument(input, 80, {
			pathsExist: async () => {
				throw new Error("FILE_OUTSIDE_PROJECT");
			},
		}),
		/FILE_OUTSIDE_PROJECT/,
	);
	await assert.rejects(
		readFileViewerDocument(
			{
				...input,
				readContent: async () => {
					throw new Error("ACCESS_DENIED");
				},
			},
			80,
			{},
		),
		/ACCESS_DENIED/,
	);
});

test("empty historical snapshots never read current disk and both sides of a diff respect the size limit", async () => {
	const io = () => assert.fail("Historical snapshots should never access today's files");
	const input = { filePath: "F:/historical.md", mode: "diff", modifiedContent: "", originalContent: "old", readContent: io, readOriginalContent: io };
	const result = await readFileViewerDocument(input, 3, { pathsExist: io, readBase64: io });
	assert.equal(result.content, "");
	assert.equal(result.original, "old");
	await assert.rejects(readFileViewerDocument(input, 2, {}), /FILE_TOO_LARGE:3:2/);
});

test("viewer applies the current read before acquiring image URLs and keeps saves scoped", () => {
	assert.match(viewer, /await readFileViewerDocument\([\s\S]*?if \(cancelled\) return;[\s\S]*?URL\.createObjectURL/);
	assert.match(viewer, /drafts\.edit\(draftKey, diskContent, value, \(latest, saved\) => writeContent\(props\.filePath, latest, props\.fileAccessScope, saved\)\)/);
	assert.match(readFileSync("src/renderer/src/hooks/useFileEditor.ts", "utf8"), /writeFileContent\(path, content, scope, saved\)/);
	assert.match(readFileSync("src/preload/index.ts", "utf8"), /invoke\(ipcChannels\.filesWriteContent, path, content, scope, saved\)/);
	assert.match(viewer, /props\.fileAccessScope\?\.sessionId, props\.fileAccessScope\?\.folderPath/);
});
