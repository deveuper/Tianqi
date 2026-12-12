import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

/** Exercise registered handlers directly, including callers that ignore the renderer controls. */
function ipc(managed) {
	const handlers = new Map();
	const writes = [];
	const updater = {
		getStatus: () => ({ hasBackup: true }),
		checkRemote: async (branch) => ({ ok: true, hasUpdate: true, branch }),
		update: async (branch) => {
			writes.push(branch);
			return { ok: true, updated: true };
		},
		restoreBuiltin: () => ({ ok: true, version: "bundled" }),
		restorePrevious: () => ({ ok: true, version: "backup" }),
	};
	const stubs = {
		electron: { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } },
		"../localProfile": { isManagedDistribution: () => managed },
	};
	const extensions = loadTsCommonJs("src/main/ipc/builtInExtensionIpc.ts", { stubs });
	const content = loadTsCommonJs("src/main/ipc/contentStoreIpc.ts", { stubs });
	extensions.registerBuiltInExtensionIpc(updater);
	content.registerContentStoreIpc(updater, content.SKILLS_STORE_CHANNELS);
	content.registerContentStoreIpc(updater, content.PROMPTS_STORE_CHANNELS);
	return { writes, invoke: (channel, branch) => handlers.get(channel)({}, branch) };
}

for (const channel of ["extensions:builtin-update-", "skills-store:update-"]) {
	test(`managed ${channel} rejects all remote writes but allows comparison and both recovery actions`, async () => {
		const { invoke, writes } = ipc(true);
		for (const branch of ["main", "dev", undefined, { managed: false }]) {
			const result = await invoke(channel + "apply", branch);
			assert.equal(result.ok, false);
			assert.equal(result.updated, false);
			assert.match(result.message, /PiDeck/);
		}
		assert.deepEqual(writes, []);
		assert.equal((await invoke(channel + "check", "dev")).branch, "dev");
		assert.equal((await invoke(channel + "check", "../other")).branch, "main");
		assert.equal((await invoke(channel + "status")).hasBackup, true);
		assert.equal((await invoke(channel + "restore")).version, "bundled");
		assert.equal((await invoke(channel + "restore-previous")).version, "backup");
	});
}

test("upstream builds and the separate prompt store retain updates with branch validation", async () => {
	const upstream = ipc(false);
	await upstream.invoke("extensions:builtin-update-apply", "dev");
	await upstream.invoke("skills-store:update-apply", "invalid");
	assert.deepEqual(upstream.writes, ["dev", "main"]);
	const managed = ipc(true);
	await managed.invoke("prompts-store:update-apply", "dev");
	assert.deepEqual(managed.writes, ["dev"]);
});

test("comparison copy shows the upstream version and changed file count in both locales", () => {
	const i18n = loadTsCommonJs("src/renderer/src/i18n.ts");
	const { upstreamComparisonText } = loadTsCommonJs("src/renderer/src/config/upstreamComparison.ts", { stubs: { "../i18n": i18n } });
	for (const locale of ["zh-CN", "en-US"]) {
		i18n.setI18nLocale(locale);
		const diff = upstreamComparisonText({ remoteVersion: "1.7.0", hasUpdate: true, changedFiles: ["a", "b"] });
		const same = upstreamComparisonText({ remoteVersion: "1.7.0", hasUpdate: false });
		assert.match(diff, /2/);
		assert.match(diff, /PiDeck.*1\.7\.0/);
		assert.match(same, /PiDeck.*1\.7\.0/);
		assert.doesNotMatch(diff + same, /可更新|最新|latest|update available|\{\w+\}/i);
	}
});

/** Render real settings panels with a fake preload and deterministic React hook lifecycle. */
function panel(kind, managed) {
	const host = quickMessageHookHost();
	const events = [];
	const notices = [];
	let different = true;
	const status = async () => ({ effectiveVersion: "1", overlay: { version: "1" }, hasOverlayFiles: true, hasBackup: true });
	const check = async () => ({ ok: true, remoteVersion: "1", hasUpdate: different, changedFiles: different ? ["changed"] : [] });
	const action = (name) => async () => {
		events.push(name);
		return { ok: true, updated: true };
	};
	const extensions = { builtInStatus: status, builtInCheck: check, builtInUpdate: action("apply"), builtInRestore: action("restore"), builtInRestorePrevious: action("previous") };
	const contentStore = { skillsStatus: status, skillsCheck: check, skillsUpdate: action("apply"), skillsRestore: action("restore"), skillsRestorePrevious: action("previous") };
	const stubs = {
		react: host.react,
		jotai: { useAtomValue: () => managed },
		"../atoms/app-ui-atoms": { managedPiAgentEditionAtom: {} },
		"../i18n": { t: (key) => key },
		"../i18n/ecosystemCopy": { ecosystemCopy: () => ({}) },
		"../utils/notice": { showNotice: (message) => notices.push(message) },
		"../desktopApi": { desktopApi: { contentStore } },
		"../components/ui-shadcn/button": { Button: "button" },
	};
	for (const name of ["table", "select", "input", "textarea"]) stubs["../components/ui-shadcn/" + name] = {};
	for (const name of ["SkillStoreTab", "SkillHubStorePanel", "ExtensionStoreTab", "ContentTabs", "ConfigShared", "ResourceImportDialog"]) stubs["./" + name] = {};
	const load = (file) => loadTsCommonJs("src/renderer/src/config/" + file + ".tsx", { stubs, globals: { window: { piDesktop: { extensions } } } });
	function find(node, match) {
		if (match(node)) return node;
		for (const child of [node?.props?.children].flat(Infinity)) {
			if (child == null) continue;
			const result = find(child, match);
			if (result) return result;
		}
	}
	let render;
	if (kind === "extensions") {
		const { BuiltInExtensionsUpdatePanel } = load("BuiltInExtensionsUpdatePanel");
		render = () => BuiltInExtensionsUpdatePanel({ onApplied() {} });
	} else {
		const tab = quickMessageHookHost();
		const { SkillsTab } = loadTsCommonJs("src/renderer/src/config/SkillsTab.tsx", { stubs: { ...stubs, react: tab.react, "./ContentStoreUpdatePanel": { ContentStoreUpdatePanel: "panel" } } });
		const tree = tab.render(() => SkillsTab({ scope: "global", data: { skills: [], locations: [] }, projectOverrides: { disabledGlobalSkills: [] }, discoverySkills: [], newName: "", newDescription: "" }));
		const child = find(tree, (node) => node?.props?.api?.check);
		const { ContentStoreUpdatePanel } = load("ContentStoreUpdatePanel");
		render = () => ContentStoreUpdatePanel(child.props);
	}
	const button = (key) => find(host.render(render), (node) => node?.type === "button" && [node.props.children].flat().includes(key));
	const click = async (key) => {
		const item = button(key);
		assert.ok(item, "missing button: " + key);
		item.props.onClick();
		await new Promise((resolve) => setImmediate(resolve));
	};
	return {
		button,
		click,
		events,
		notices,
		same: () => {
			different = false;
		},
	};
}

for (const [kind, prefix] of [
	["extensions", "config.builtInExt."],
	["skills", "config.contentStore."],
]) {
	test(`managed ${kind} show upstream differences even at equal versions, and retain recovery`, async () => {
		const h = panel(kind, true);
		assert.equal(h.button(prefix + "update"), undefined);
		await h.click("config.upstream.compare");
		assert.equal(h.notices.at(-1), "config.upstream.different");
		h.same();
		await h.click("config.upstream.compare");
		assert.equal(h.notices.at(-1), "config.upstream.same");
		await h.click(prefix + "restore");
		await h.click(prefix + "restorePrevious");
		assert.deepEqual(h.events, ["restore", "previous"]);
	});

	test(`upstream ${kind} still support direct updates`, async () => {
		const h = panel(kind, false);
		await h.click(prefix + "update");
		assert.deepEqual(h.events, ["apply"]);
	});
}
