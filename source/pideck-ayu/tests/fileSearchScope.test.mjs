import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

function fixture() {
	const host = quickMessageHookHost();
	const react = { ...host.react, useId: () => "list", useMemo: (fn, deps) => host.react.useCallback(fn(), deps) };
	const pending = [];
	const opened = [];
	let timer;
	const { useFileSearch } = loadTsCommonJs("src/renderer/src/hooks/useFileSearch.ts", {
		stubs: { react },
		globals: {
			window: { piDesktop: { files: { search: (id, query) => new Promise((resolve) => pending.push({ id, query, resolve })) } } },
			setTimeout: (fn) => (timer = fn),
			clearTimeout: () => (timer = undefined),
		},
	});
	const { FileSearchResults } = loadTsCommonJs("src/renderer/src/components/session/FileSearchResults.tsx", {
		stubs: {
			react,
			"lucide-react": { Search: "svg", X: "svg" },
			"../../lib/utils": {},
			"../ui-shadcn/button": { Button: "button" },
			"../../fileIcons": {},
			"../../i18n": { t: (key) => key },
			"../app/AppUtils": {},
		},
	});
	const render = (projectId, projectRoot) =>
		host.render(() => {
			const search = useFileSearch({ projectId, projectRoot });
			const view = FileSearchResults({ ...search, onViewFile: (path) => opened.push(path) });
			const input = view.props.children[0].props.children.find((node) => node?.type === "input");
			return { ...search, enter: () => input.props.onKeyDown({ nativeEvent: {}, key: "Enter", preventDefault() {} }) };
		});
	function runTimer() {
		const fn = timer;
		timer = undefined;
		assert.ok(fn, "the target must get a fresh search even when the query is unchanged");
		fn();
		return pending.shift();
	}
	return { render, runTimer, opened };
}

const hit = (root) => ({ path: root + "/index.ts", name: "index.ts", relativePath: "index.ts", type: "file" });

for (const nextId of ["same", "other"]) {
	test("hides rows and blocks Enter on root change with " + nextId + " project ID until the new search settles", async () => {
		const { render, runTimer, opened } = fixture();
		render("same", "/old").setQuery("index");
		render("same", "/old");
		runTimer().resolve([hit("/old")]);
		await new Promise(setImmediate);
		assert.equal(render("same", "/old").results[0].path, "/old/index.ts");
		const switched = render(nextId, "/new");
		switched.enter();
		assert.deepEqual(opened, []);
		assert.equal(switched.results, null);
		assert.equal(switched.isSearching, true);
		const request = runTimer();
		assert.equal(request.id, nextId);
		request.resolve([hit("/new")]);
		await new Promise(setImmediate);
		const current = render(nextId, "/new");
		assert.equal(current.isSearching, false);
		current.enter();
		assert.deepEqual(opened, ["/new/index.ts"]);
	});
}

test("a late response from the old root cannot become selectable during the new debounce", async () => {
	const { render, runTimer, opened } = fixture();
	render("same", "/old").setQuery("index");
	render("same", "/old");
	const late = runTimer();
	render("same", "/new");
	late.resolve([hit("/old")]);
	await new Promise(setImmediate);
	const current = render("same", "/new");
	current.enter();
	assert.deepEqual(opened, []);
	assert.equal(current.isSearching, true);
});
