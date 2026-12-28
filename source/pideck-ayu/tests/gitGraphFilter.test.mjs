import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

function fixture(overrides = {}) {
	const host = quickMessageHookHost();
	const calls = [];
	const react = { ...host.react, useMemo: (fn, deps) => host.react.useCallback(fn(), deps) };
	const jsx = (type, props) => ({ type, props });
	const { SourceControlGraph } = loadTsCommonJs("src/renderer/src/components/app/git/GitGraph.tsx", {
		stubs: {
			react,
			"react/jsx-runtime": { jsx, jsxs: jsx },
			"react-dom": {},
			"lucide-react": {},
			"../AppParts": {},
			"../../ui-shadcn/dropdown-menu": {},
			"../../ui-shadcn/button": {},
			"../../../utils/notice": {},
			"../../../i18n": { t: (key) => key },
			"./GitResourceTree": {},
			"./GitPanelControls": { GitCompactFilter: "filter" },
		},
		globals: { window: { addEventListener() {}, removeEventListener() {} } },
	});
	function filter(node, match = (item) => item?.type === "filter") {
		if (match(node)) return node.props;
		for (const child of [node?.props?.children].flat()) {
			const result = child && filter(child, match);
			if (result) return result;
		}
	}
	const props = {
		open: true, projectId: "demo", branches: ["main", "dev"],
		commitLog: async (_, options) => { calls.push(["log", options.ref, options.allBranches]); return []; },
		commitCount: async (_, options) => { calls.push(["count", options.ref, options.allBranches]); return 0; },
		...overrides,
	};
	return { calls, render: (currentBranch, match) => filter(host.render(() => SourceControlGraph({ ...props, currentBranch })), match) };
}

test("graph follows checkout, respects explicit all and pinned branches, and allows returning to HEAD", () => {
	const { render, calls } = fixture();
	const start = render("main");
	assert.deepEqual(calls, [["log", "refs/heads/main", false], ["count", "refs/heads/main", false]]);
	assert.ok(start.options.find((o) => o.value === start.value).label.includes("main"));
	const onDev = render("dev");
	assert.deepEqual(calls.slice(-2), [["log", "refs/heads/dev", false], ["count", "refs/heads/dev", false]]);
	onDev.onChange(onDev.options.find((o) => o.label === "common.all").value);
	render("dev");
	assert.deepEqual(calls.slice(-2), [["log", undefined, true], ["count", undefined, true]]);
	render("main").onChange("dev");
	render("main");
	render("dev");
	assert.equal(calls.length, 8);
	assert.deepEqual(calls.slice(-2), [["log", "refs/heads/dev", false], ["count", "refs/heads/dev", false]]);
	render("dev").onChange(start.value);
	render(null);
	assert.deepEqual(calls.slice(-2), [["log", "HEAD", false], ["count", "HEAD", false]]);
});

test("opening in detached HEAD never scans all branches", () => {
	const { render, calls } = fixture();
	render(null);
	assert.deepEqual(calls, [["log", "HEAD", false], ["count", "HEAD", false]]);
});

test("branch picker and history agree when a tag has the same name", async (t) => {
	const { execFileSync } = await import("node:child_process");
	const { mkdtempSync, rmSync } = await import("node:fs");
	const { tmpdir } = await import("node:os");
	const { join } = await import("node:path");
	const cwd = mkdtempSync(join(tmpdir(), "git-graph-test-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const git = (...args) => execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=disabled", ...args], { cwd, stdio: "pipe" });
	git("init", "-b", "main");
	git("commit", "--allow-empty", "-m", "base");
	git("tag", "dev");
	git("switch", "-c", "dev");
	git("commit", "--allow-empty", "-m", "next");
	const { GitService } = loadTsCommonJs("src/main/git/GitService.ts", {
		stubs: { "../fs/trash": {}, "../rewind/checkpointConstants": {}, "./gitProcess": {}, "./gitExecutable": { currentGitExecutable: () => "git" }, "../../shared/types": {} },
	});
	const service = new GitService();
	const { current, branches } = await service.getBranches(cwd);
	assert.deepEqual([...branches], ["dev", "main"]);
	const host = fixture();
	host.render(current);
	const [, ref, allBranches] = host.calls[0];
	assert.equal(await service.getCommitCount(cwd, { ref, allBranches }), 2);
	assert.equal((await service.getCommitLog(cwd, { ref, allBranches })).length, 2);
});

test("a failed count still permits another page, and a different branch starts small", async () => {
	const limits = [];
	const { render } = fixture({
		commitLog: async (_, { maxEntries }) => {
			limits.push(maxEntries);
			return Array.from({ length: 30 }, (_, index) => ({
				hash: String(index), parents: [], refNames: [], authorName: "test", message: "fixture",
			}));
		},
		commitCount: async () => 0,
	});
	render("main");
	await new Promise((resolve) => setImmediate(resolve));
	const more = render("main", (item) => item?.props?.children === "git.loadMore");
	more.onClick();
	render("main");
	render("dev");
	assert.deepEqual(limits, [30, 60, 30]);
});
