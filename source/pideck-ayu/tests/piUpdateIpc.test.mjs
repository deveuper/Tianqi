import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

function harness(managed = false, options = {}) {
	const handlers = new Map();
	const errors = [];
	let version = "0.87.1";
	let failure;
	const { registerSystemIpc } = loadTsCommonJs("src/main/ipc/systemIpc.ts", {
		stubs: {
			electron: { ipcMain: { handle: (name, fn) => handlers.set(name, fn), on: () => {} }, app: { getPath: () => process.env.TEMP, getVersion: () => "0.7.7", getAppPath: () => process.cwd(), on: () => {} }, BrowserWindow: { getAllWindows: () => [] } },
			"../utils/appInfoTimes": { resolveAppTimes: () => ({}) },
			"../localProfile": {
				isManagedDistribution: () => managed,
				getLocalReleaseDirectory: () => "D:/SampleDesktop/releases",
				resolveManagedPiRuntime: options.resolve ?? (() => ({ version: "1.7.0" })),
			},
		},
	});
	registerSystemIpc({
		mainCopy: (key) => key,
		getMainWindow: () => null,
		settingsStore: { get: () => options.settings ?? {} },
		piLocator: { check: options.check ?? (async () => ({ installed: true, version })) },
		appLogger: { info: async () => {}, warn: async () => {}, error: async (...args) => errors.push(args) },
		extensionManager: {
			updatePi: async () => {
				if (failure) throw failure;
				version = "1.0.0";
				return { command: "Pi", updated: true, output: "OK" };
			},
		},
	});
	return {
		errors,
		fail: (error) => {
			failure = error;
		},
		info: () => handlers.get("app:info")(),
		update: () => handlers.get("pi:update")(),
	};
}

test("managed distribution exposes its own public downloads without changing upstream builds", async () => {
	const info = await harness(true).info();
	assert.equal(info.managedDistribution, true);
	assert.equal(info.releasesUrl, "https://github.com/deveuper/Tianqi/releases");
	assert.equal(info.localReleaseDirectory, "D:/SampleDesktop/releases");
	assert.equal((await harness().info()).releasesUrl, "https://github.com/ayuayue/PiDeck/releases");
});

test("managed About reports the verified slot without competing with the cold CLI health check", async () => {
	let checks = 0;
	const h = harness(true, { check: async () => { checks++; return { installed: false }; } });
	assert.equal((await h.info()).piVersion, "1.7.0");
	assert.equal(checks, 0);
});

test("a missing managed slot can recover on a later About request", async () => {
	let reads = 0;
	const h = harness(true, { resolve: () => {
		if (++reads === 1) throw new Error("missing runtime");
		return { version: "1.7.0" };
	} });
	const [a, b] = await Promise.all([h.info(), h.info()]);
	assert.equal(a.piVersion, undefined);
	assert.equal(b.piVersion, undefined);
	assert.equal((await h.info()).piVersion, "1.7.0");
	assert.equal(reads, 2);
});

test("WSL and custom Pi selections still report the selected CLI", async () => {
	for (const settings of [{ wslEnabled: true }, { customPiPath: "D:/example/pi.cmd" }]) {
		assert.equal((await harness(true, { settings }).info()).piVersion, "0.87.1");
	}
});

test("successful core update invalidates About version without replacing the shell", async () => {
	const h = harness();
	assert.equal((await h.info()).piVersion, "0.87.1");
	await h.update();
	assert.equal((await h.info()).piVersion, "1.0.0");
	assert.equal((await h.info()).version, "0.7.7");
});

test("failed core update logs the real error and leaves the detected version unchanged", async () => {
	const h = harness();
	h.fail(new Error("Candidate RPC probe failed"));
	await assert.rejects(h.update(), /Candidate RPC probe failed/);
	assert.equal((await h.info()).piVersion, "0.87.1");
	assert.match(h.errors[0][2].error, /Candidate RPC probe failed/);
});
