import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const base = "src/renderer/src/";
const web = base + "web/webEfficiency.ts";
const { prepareWebTurn, visitHistory } = loadTsCommonJs(web);

test("web sends only the newly composed user turn intact, never repeats history", () => {
	const last = { id: "new", role: "user", parts: [{ type: "text", text: "完整\n  任务" }] };
	const messages = Array(45000).fill({ role: "assistant", content: "old ".repeat(24) }).concat(last);
	const { body } = prepareWebTurn({ id: "s", messages, trigger: "submit-message" });
	assert.equal(body.messages.length, 1);
	assert.equal(body.messages[0], last);
	assert.equal(body.id, "s");
	assert.equal(body.messageId, "new");
	assert.equal(prepareWebTurn({ id: "s", messages, messageId: "retry" }).body.messageId, "retry");
	assert.throws(() => prepareWebTurn({ messages: messages.slice(-2, -1) }));
	assert.equal(messages.length, 45001);
});

test("web evicts inactive histories and cursors together without trimming the open page", () => {
	const ids = new Set(["a", "b", "c", "d", "e", "f"]);
	const pages = { a: [], b: [], c: Array(5000), d: [], e: Array(310), f: [] };
	const meta = { ...pages };
	visitHistory("c", ids, pages, meta);
	assert.deepEqual([...ids], ["b", "d", "f", "c"]);
	assert.deepEqual(Object.keys(pages), Object.keys(meta));
	assert.equal(pages.c.length, 5000);
	visitHistory("a", ids, pages, meta);
	assert.equal(meta.c, undefined);
	assert.equal(pages.c, undefined);
});

test("visible polling skips overlaps, suspends in background and restores once", async () => {
	let tick;
	const page = new EventTarget();
	const { pollVisible } = loadTsCommonJs(web, { globals: {
		setInterval(cb) { tick = cb; return 1; }, clearInterval() { tick = undefined; },
	} });
	let calls = 0;
	let done;
	const cancel = pollVisible(() => new Promise(resolve => { calls++; done = resolve; }), 1000, page);
	await tick();
	assert.equal(calls, 1);
	done();
	await new Promise(resolve => setImmediate(resolve));
	page.hidden = true;
	page.dispatchEvent(new Event("visibilitychange"));
	assert.equal(tick, undefined);
	page.hidden = false;
	page.dispatchEvent(new Event("visibilitychange"));
	assert.equal(calls, 2);
	cancel();
	done();
	page.dispatchEvent(new Event("visibilitychange"));
	assert.equal(tick, undefined);
});

test("updates count package ownership once and preserve ambiguous, project and built-in rules", () => {
	const { packageUpdateRows } = loadTsCommonJs(base + "components/app/settings/resourceUpdateQueue.ts");
	let reads = 0;
	const items = Array.from({length: 3000}, (_, id) => ({
		id, get source() { reads++; return String(Math.max(id, 1)); }, scope: "user", hasUpdate: true,
	}));
	items[2].scope = "project";
	const rows = packageUpdateRows([...items, { builtIn: true, source: "3" }]);
	assert.deepEqual([...rows.slice(0,4).map(row => row.status)], ["manual","manual","manual","available"]);
	assert.equal(rows.length, 3000);
	assert.ok(reads < items.length * 8);
});

test("Boss notes preserve drafts and stay editable when re-routing", () => {
	const { prefixBossHandoff } = loadTsCommonJs(base + "composerBehavior.ts", { stubs: {
		"../../shared/piExtensionCommands": {}, "./components/session/composer/referenceBlocks": {},
	} });
	const route = { target: "codex/design", instruction: "请核实" };
	const draft = prefixBossHandoff("任务\n第二行", route);
	assert.equal(draft, "/boss run codex/design 任务\n第二行\n\n请核实");
	assert.equal(prefixBossHandoff(draft, route), draft);
	assert.equal(prefixBossHandoff(draft, {target: "moa", from: "codex/design"}), "/moa --from-boss codex/design 任务\n第二行\n\n请核实");
});
