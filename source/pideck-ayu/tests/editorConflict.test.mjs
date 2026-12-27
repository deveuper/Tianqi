import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { FileEditorDrafts } = loadTsCommonJs("src/renderer/src/utils/fileEditorDrafts.ts", { globals: { Error } });
const writer = () => loadTsCommonJs("src/main/files/writeEditorText.ts", { globals: { Error } }).writeEditorText;
async function fixture(t, text) {
	const root = await mkdtemp(join(tmpdir(), "tianqi-draft-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const path = join(root, "文件.md");
	await writeFile(path, text);
	return path;
}

test("two saves advance the expected text only after the previous write succeeds", async () => {
	const drafts = new FileEditorDrafts();
	const seen = [];
	const write = async (value, saved) => {
		seen.push([value, saved]);
		if (value === "one") drafts.edit("k", "stale", "two", write);
	};
	drafts.edit("k", "disk", "one", write);
	assert.ok(await drafts.save("k"));
	assert.deepEqual(seen, [["one", "disk"], ["two", "one"]]);
});

test("a same-length external edit survives autosave and the local draft is recoverable", async (t) => {
	const path = await fixture(t, "new!");
	const write = writer();
	const drafts = new FileEditorDrafts();
	drafts.edit(path, "old!", "local", (next, saved) => write(path, next, saved));
	assert.equal(await drafts.save(path), false);
	assert.match(drafts.get(path).error, /EDITOR_DISK_CONFLICT/);
	assert.equal(drafts.get(path).content, "local");
	assert.equal(await readFile(path, "utf8"), "new!");
	await writeFile(path, "old!");
	assert.ok(await drafts.save(path));
	assert.equal(await readFile(path, "utf8"), "local");
});

test("a missing or externally replaced empty file is never recreated by a stale save", async (t) => {
	const path = await fixture(t, "");
	const write = writer();
	await rm(path);
	await assert.rejects(write(path, "local", ""), /EDITOR_DISK_CONFLICT/);
	await assert.rejects(readFile(path), { code: "ENOENT" });
	await writeFile(path, "external");
	await assert.rejects(write(path, "local", ""), /EDITOR_DISK_CONFLICT/);
	assert.equal(await readFile(path, "utf8"), "external");
});

test("concurrent editors serialize the same baseline, including BOM and shorter UTF-8 edits", async (t) => {
	const base = "\ufeff多语言\r\n";
	const path = await fixture(t, base);
	const write = writer();
	const alias = path.replaceAll("\\", "/").replace("/文件.md", "/./文件.md");
	const results = await Promise.allSettled([write(path, "短", base), write(alias, "other", base)]);
	assert.deepEqual(results.map(r => r.status), ["fulfilled", "rejected"]);
	assert.match(results[1].reason.message, /EDITOR_DISK_CONFLICT/);
	assert.equal(await readFile(path, "utf8"), "短");
	await write(path, "", "短");
	assert.equal((await readFile(path)).length, 0);
});
