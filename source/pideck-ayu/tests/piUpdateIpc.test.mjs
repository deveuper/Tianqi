import assert from "node:assert/strict";
import test from "node:test";
import { win32 } from "node:path";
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
		settingsStore: { get: () => ({ ...options.settings }), update: options.save ?? (async (patch) => Object.assign(options.settings, patch)) },
		piLocator: options.locator ?? { check: options.check ?? (async () => ({ installed: true, version })), validateCustomPath: options.validate },
		modelCapabilityCache: { watchConfigDirectory() {} },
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
		check: (cache) => handlers.get("pi:check")(null, cache !== "startup", cache),
		save: (patch) => handlers.get("settings:update")(null, patch),
		validate: (path) => handlers.get("pi:check-custom")(null, path),
		update: () => handlers.get("pi:update")(),
	};
}

function locatorFixture(managed = true) {
	const calls = [];
	const runtime = { cli: "D:\\Managed Pi\\dist\\cli.js", node: "D:\\Managed Pi\\node.exe", version: "1.7.0" };
	const { mainProcessT } = loadTsCommonJs("src/shared/i18n/mainProcessCopy.ts");
	const { PiLocator } = loadTsCommonJs("src/main/pi/PiLocator.ts", {
		globals: { process: { platform: "win32", arch: "x64", env: {} } },
		stubs: {
			electron: { app: {} },
			"node:path": win32,
			"node:fs": { existsSync: (path) => path === runtime.cli || path.endsWith("wsl.exe") },
			"node:child_process": {
				execFile(command, args, options, callback) {
					calls.push({ command, args: [...args] });
					callback(null, Buffer.from(command === runtime.node ? runtime.version : "2.4.1"), Buffer.alloc(0));
					return {};
				},
			},
			"../localProfile": { isManagedDistribution: () => managed, resolveManagedPiRuntime: () => runtime },
			"../terminal/terminalPrograms": {},
			"../sessions/sessionProxyPolicy": {},
		},
	});
	const locator = new PiLocator((key, params) => mainProcessT("zh-CN", key, params));
	locator.getSearchDirs = () => [];
	locator.createProcessEnv = () => ({});
	return { locator, runtime, calls };
}

test("managed validation and saved legacy paths reject other local commands before launching or saving", async () => {
	const { locator, calls } = locatorFixture();
	const settings = { customPiPath: "", piInstall: { command: "managed", version: "1.7.0" } };
	const h = harness(true, { settings, locator });
	for (const path of ["D:/test/pi.cmd", '"D:/test/other.exe"', "D:/test/cli.js", "D:/test/pi.ps1", "pi"]) {
		const result = await h.validate(path);
		assert.equal(result.installed, false);
		assert.match(result.error, /清空自定义/);
		assert.equal(settings.customPiPath, "");
		assert.equal(settings.piInstall.version, "1.7.0");
		assert.throws(() => locator.resolveCommand(path), /清空自定义/);
		assert.equal((await locator.check(path)).error, result.error);
	}
	await assert.rejects(h.save({ customPiPath: "D:/test/pi.cmd" }), /清空自定义/);
	settings.customPiPath = "D:/legacy/pi.cmd";
	assert.equal((await h.check("inline")).installed, false);
	assert.equal(settings.piInstall, undefined);
	assert.equal(settings.customPiPath, "D:/legacy/pi.cmd");
	assert.deepEqual(calls, []);
	await h.save({ customPiPath: "" });
	assert.equal((await h.check("inline")).version, "1.7.0");
});

test("the managed CLI is validated via its own Node and canonical entry", async () => {
	const { locator, runtime, calls } = locatorFixture();
	const settings = {};
	const h = harness(true, { settings, locator });
	const result = await h.validate('"' + runtime.cli.toUpperCase() + '"');
	assert.equal(result.installed, true);
	assert.equal(result.version, runtime.version);
	assert.equal(settings.customPiPath, runtime.cli);
	assert.equal(settings.piInstall.command, runtime.cli);
	assert.deepEqual(calls, [{ command: runtime.node, args: [runtime.cli, "--version"] }]);
});

test("WSL Linux paths and unmanaged custom executables still use their own launchers", async () => {
	const { locator, calls } = locatorFixture();
	const linux = await locator.validateCustomPath("/home/dev/bin/pi", true, "Ubuntu", "dev");
	assert.equal(linux.installed, true);
	assert.equal(linux.command, "/home/dev/bin/pi");
	assert.match(calls[0].command, /wsl\.exe$/);
	assert.ok(calls[0].args.includes(linux.command));
	const upstream = locatorFixture(false);
	assert.equal((await upstream.locator.validateCustomPath("D:/test/pi.exe")).installed, true);
	assert.match(upstream.calls[0].args.at(-1), /D:\/test\/pi\.exe --version/);
});

test("WSL validation and direct settings writes reject host commands and foreign targets without executing them", async () => {
	const { locator, runtime, calls } = locatorFixture();
	const settings = { customPiPath: "", wslEnabled: true, wslDistro: "Ubuntu", wslUser: "dev" };
	const h = harness(true, { settings, locator });
	for (const path of [runtime.cli, "D:/test/other.cmd", "pi", "/mnt/c/test/pi.exe", "//server/share/pi.exe", "wsl://Ubuntu/dev/-e", "wsl://Ubuntu/dev//mnt/c/pi", "wsl://Other/dev//bin/pi", "wsl://Ubuntu/root//bin/pi"]) {
		const failed = await h.validate(path);
		assert.equal(failed.installed, false, path);
		assert.match(failed.error, /WSL/);
		await assert.rejects(h.save({ customPiPath: path }), /WSL/);
		assert.equal(settings.customPiPath, "");
		assert.equal(settings.piInstall, undefined);
	}
	assert.deepEqual(calls, []);
});

test("valid WSL selections resolve to the same target, while legacy host paths can be cleared", async () => {
	const { locator, runtime, calls } = locatorFixture();
	const settings = { customPiPath: runtime.cli, wslEnabled: true, wslDistro: "Ubuntu", wslUser: "dev" };
	const h = harness(true, { settings, locator });
	const resolve = () => locator.resolveCommand(settings.customPiPath, settings.wslEnabled, settings.wslDistro, settings.wslUser);
	await h.save({ piEnvironmentChecked: true });
	assert.equal(resolve(), "wsl://Ubuntu/dev/pi");
	await h.save({ customPiPath: "" });
	const marker = "wsl://Ubuntu/dev//home/dev/bin/pi";
	for (const path of ["/home/dev/bin/pi", marker]) {
		await h.save({ customPiPath: path });
		assert.equal(resolve(), marker);
		assert.equal((await h.validate(path)).version, "2.4.1");
		assert.equal(settings.piInstall.command, path);
		assert.equal(resolve(), marker);
		await h.save({ customPiPath: "" });
		assert.equal(settings.piInstall, undefined);
	}
	await h.save({ wslEnabled: false, customPiPath: marker });
	assert.equal(resolve(), marker);
	assert.equal((await h.validate(marker)).version, "2.4.1");
	await h.save({ wslEnabled: true });
	await assert.rejects(h.save({ wslDistro: "Other" }), /WSL/);
	await assert.rejects(h.save({ wslUser: "other" }), /WSL/);
	assert.equal(resolve(), marker);
	await h.save({ customPiPath: "", wslUser: "other" });
	assert.equal(resolve(), "wsl://Ubuntu/other/pi");
	assert.equal(locator.resolveCommand(marker, true, "Ubuntu", "other"), "wsl://Ubuntu/other/pi");
	assert.equal(calls.length, 3);
	assert.ok(calls.every((call) => call.command.endsWith("wsl.exe") && call.args.includes("/home/dev/bin/pi")));
});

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

test("About follows the saved Pi source across repeated switches and only caches matching requests", async () => {
	const settings = { customPiPath: "D:/cli-a", wslEnabled: false, wslDistro: "alpha", wslUser: "me" };
	let checks = 0;
	const h = harness(true, {
		settings,
		check: async (path, wsl, distro, user) => {
			checks++;
			return { installed: true, version: wsl ? [distro, user, path].join("/") : path };
		},
	});
	assert.equal((await h.info()).piVersion, "D:/cli-a");
	settings.customPiPath = "D:/cli-b";
	assert.equal((await h.info()).piVersion, "D:/cli-b");
	settings.customPiPath = "";
	assert.equal((await h.info()).piVersion, "1.7.0");
	settings.wslEnabled = true;
	assert.equal((await h.info()).piVersion, "alpha/me/");
	settings.wslDistro = "beta";
	assert.equal((await h.info()).piVersion, "beta/me/");
	settings.wslUser = "other";
	await Promise.all([h.info(), h.info()]);
	assert.equal((await h.info()).piVersion, "beta/other/");
	settings.wslEnabled = false;
	assert.equal((await h.info()).piVersion, "1.7.0");
	assert.equal(checks, 5);
});

test("a slow obsolete source cannot displace a newer response or repopulate a previous source cache", async () => {
	const settings = { customPiPath: "D:/cli" };
	const old = Promise.withResolvers();
	let checks = 0;
	const h = harness(true, { settings, check: async () => (++checks === 1 ? old.promise : { installed: true, version: "2.0.0" }) });
	const first = h.info();
	settings.customPiPath = "";
	const managed = h.info();
	settings.customPiPath = "D:/cli";
	const replacement = h.info();
	old.resolve({ installed: false });
	await first;
	assert.equal((await managed).piVersion, "1.7.0");
	assert.equal((await replacement).piVersion, "2.0.0");
	assert.equal((await h.info()).piVersion, "2.0.0");
	assert.equal(checks, 2);
});

test("saved source changes drop the old CLI cache and cancel delayed custom-path writes", async () => {
	const settings = { wslEnabled: false, customPiPath: "", piInstall: { command: "pi", version: "1.7.0" } };
	const old = Promise.withResolvers();
	const h = harness(true, { settings, validate: (path) => (path === "old" ? old.promise : { installed: true, command: path, version: "1.8.0" }) });
	const pending = h.validate("old");
	await h.save({ wslDistro: "alpha" });
	assert.equal(settings.piInstall.version, "1.7.0");
	await h.save({ wslEnabled: true });
	assert.equal(settings.piInstall, undefined);
	await h.save({ wslEnabled: false });
	old.resolve({ installed: true, command: "old", version: "0.87.1" });
	assert.equal((await pending).installed, false);
	assert.equal(settings.customPiPath, "");
	await h.validate("current");
	assert.equal(settings.piInstall.version, "1.8.0");
	await h.save({ customPiPath: "" });
	assert.equal(settings.piInstall, undefined);
	assert.equal((await h.info()).piVersion, "1.7.0");
});

test("old successful and missing probes cannot write while a new source is awaiting disk save", async () => {
	const settings = { customPiPath: "", wslEnabled: false };
	let slow, entered, release;
	const current = { installed: true, command: "D:/current.cmd", version: "2.0.0" };
	const h = harness(true, {
		settings,
		check: () => slow.promise,
		validate: () => current,
		save: async (patch) => {
			Object.assign(settings, patch);
			entered.resolve();
			await release.promise;
			return { ...settings };
		},
	});
	for (const mode of ["startup", "manual", "inline", undefined]) {
		for (const installed of [true, false]) {
			slow = Promise.withResolvers();
			entered = Promise.withResolvers();
			release = Promise.withResolvers();
			const pending = h.check(mode);
			const saving = installed ? h.save({ wslEnabled: !settings.wslEnabled }) : h.validate(current.command);
			await entered.promise;
			slow.resolve({ installed, command: "old", version: "1.7.0" });
			await new Promise((resolve) => setImmediate(resolve));
			release.resolve();
			await saving;
			assert.equal((await pending).superseded, true);
			assert.equal(settings.piInstall?.version, installed ? undefined : current.version);
			assert.equal(settings.piEnvironmentChecked, undefined);
		}
	}
});

test("only explicit fresh checks own the install cache and startup flag", async () => {
	const settings = {};
	const status = { installed: true, command: "pi", version: "1.7.0" };
	const h = harness(true, { settings, check: async () => ({ ...status }) });
	await h.check();
	assert.equal(settings.piInstall, undefined);
	await h.check("manual");
	assert.equal(settings.piInstall.version, "1.7.0");
	assert.equal(settings.piEnvironmentChecked, undefined);
	await h.save({ piInstall: { command: "stale", version: "0.87.1" } });
	assert.equal(settings.piInstall.version, "1.7.0");
	await h.check("startup");
	assert.equal(settings.piEnvironmentChecked, true);
	status.installed = false;
	await h.check("inline");
	assert.equal(settings.piInstall, undefined);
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
