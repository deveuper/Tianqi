import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

function fixture(renameWithRetry) {
	const writes = [];
	const audit = [];
	const { SettingsStore } = loadTsCommonJs("src/main/settings/SettingsStore.ts", {
		stubs: {
			electron: { app: { getPath: () => "desktop" }, Menu: { setApplicationMenu() {} } },
			"node:fs": { readFileSync: () => "{}" },
			"node:fs/promises": {
				async mkdir() {},
				async writeFile(_path, json) { writes.push(JSON.parse(json)); },
				async copyFile() {},
			},
			"../utils/fsRetry": { renameWithRetry },
			"../localProfile": { getPiAgentDir: () => "agent" },
			"../git/gitExecutable": {},
			"../logging/sharedLogger": {
				getAppLogger: () => ({ info: (_category, _message, { keys }) => audit.push([...keys]) }),
			},
		},
	});
	return { store: new SettingsStore(), writes, audit };
}

test("failed registry save stays private and a queued unrelated save keeps the last committed source", async () => {
	let attempts = 0;
	const { store, writes, audit } = fixture(async () => {
		if (++attempts === 1) throw new Error("rename denied");
	});
	const failed = assert.rejects(store.update({ pluginRegistry: "npmmirror" }), /rename denied/);
	const other = store.update({ theme: "dark" });
	assert.equal(store.get().pluginRegistry, "npm");
	assert.equal(store.get().theme, "dark");
	await failed;
	assert.equal((await other).pluginRegistry, "npm");
	assert.deepEqual(writes.map((s) => s.pluginRegistry), ["npmmirror", "npm"]);
	assert.deepEqual(audit, [["theme"]]);
});

test("queued registry changes publish in rename order and preserve intervening settings", async () => {
	const started = Promise.withResolvers();
	const release = Promise.withResolvers();
	const { store, writes, audit } = fixture(async () => {
		started.resolve();
		await release.promise;
	});
	const first = store.update({ pluginRegistry: "npmmirror" });
	await started.promise;
	assert.equal(store.get().pluginRegistry, "npm");
	const other = store.update({ theme: "light" });
	const next = store.update({ pluginRegistry: "npm" });
	release.resolve();
	assert.equal((await first).pluginRegistry, "npmmirror");
	assert.equal((await other).pluginRegistry, "npmmirror");
	assert.equal((await next).pluginRegistry, "npm");
	assert.equal(store.get().theme, "light");
	assert.deepEqual(writes.map((s) => s.pluginRegistry), ["npmmirror", "npmmirror", "npm"]);
	assert.deepEqual(audit, [["pluginRegistry"], ["theme"], ["pluginRegistry"]]);
});

test("a failed switch back and invalid input leave the committed mirror in window notifications", async () => {
	let attempts = 0;
	const { store, writes } = fixture(async () => {
		if (++attempts === 2) throw new Error("rename denied");
	});
	const first = store.update({ pluginRegistry: "npmmirror" });
	const failed = assert.rejects(store.update({ pluginRegistry: "npm" }), /rename denied/);
	await Promise.all([first, failed]);
	await store.update({ pluginRegistry: "invalid", theme: "dark" });
	const notifications = [];
	store.notifyTitleBarChange({
		isDestroyed: () => false,
		webContents: { send: (channel, settings) => notifications.push([channel, settings.pluginRegistry]) },
	});
	assert.deepEqual(notifications, [["settings:apply-window", "npmmirror"]]);
	assert.deepEqual(writes.map((s) => s.pluginRegistry), ["npmmirror", "npm", "npmmirror"]);
});
