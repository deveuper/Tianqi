import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const npm = "https://registry.npmjs.org/";
const mirror = "https://registry.npmmirror.com/";
const inventory = [
	"User packages:",
	"  npm:@scope/pkg (filtered)", "    /user/pkg",
	"  npm:pinned@1.0.0", "    /user/pinned",
	"  npm:other@beta", "    /user/other",
	"  file:local", "    /user/local",
	"Project packages:",
	"  npm:@scope/pkg@latest", "    /project/pkg",
].join("\n");

function harness(managed = true) {
	const calls = [];
	const settings = {};
	const base = Object.freeze({
		NPM_CONFIG_REGISTRY: "https://ignored.invalid/",
		NPM_TOKEN: "private", NODE_AUTH_TOKEN: "private",
		"npm_config_//registry.npmjs.org/:_authToken": "private",
		Npm_Config_UserConfig: "private", npm_config_cache: "cached",
	});
	let now = 1;
	const { ExtensionManager } = loadTsCommonJs("src/main/extensions/ExtensionManager.ts", {
		globals: { Date: { now: () => now } },
		stubs: {
			"node:child_process": {
				execFile(command, args, options, done) {
					const view = args.includes("view");
					calls.push({ command, args: [...args], ...options, view });
					const output = view ? (options.env.npm_config_registry === mirror ? "3.0.0" : "2.0.0") : args.includes("list") ? inventory : "ok";
					queueMicrotask(() => done(null, output, ""));
				},
			},
			"node:fs/promises": { readFile: async (path) => JSON.stringify({ version: path.includes("project") ? "2.0.0" : "1.0.0" }) },
			"../localProfile": {
				isManagedDistribution: () => managed,
				resolveManagedPiRuntime: () => ({ node: "/bin/node" }),
				getPiAgentDir: () => "/agent",
				getLocalHome: () => "/home",
			},
			"../fs/trash": {}, "../logging/sharedLogger": {}, "../git/gitExecutable": {}, "../pi/managedPiUpdate": {},
			"../resourceWhitelist": { readSettingsObject: () => ({}), readConfiguredNpmCommand: () => ["custom-npm"] },
			"./builtInExtensions": { BUILT_IN_EXTENSIONS: [] },
			"./computerUseRuntimePatch": { patchInstalledComputerUse: async () => ({ status: "missing" }) },
			"./extensionDiscovery": { discoverExtensionEntries: () => [] },
		},
	});
	const manager = new ExtensionManager({
		check: async () => ({ installed: true, version: "1.0.0" }),
		resolveCommand: () => "pi",
		createInvocation: (command, args) => ({ command, args, shell: false }),
		createProcessEnv: () => ({ ...base }),
	}, () => settings);
	return { manager, settings, calls, base, views: () => calls.filter((call) => call.view), advance: (ms) => { now += ms; } };
}

test("plugin registry is allowlisted, applies to npm installs and updates only, and isolates credentials", async () => {
	const { manager, settings, calls, base } = harness();
	settings.pluginRegistry = "https://invalid.example/";
	await manager.install("npm:@scope/pkg@1.2.3");
	assert.equal(calls[0].env.npm_config_registry, npm);
	assert.equal(calls[0].env.NPM_CONFIG_REGISTRY, undefined);
	settings.pluginRegistry = "npmmirror";
	await manager.install("npm:@scope/pkg@1.2.3", { projectRoot: "/project" });
	assert.deepEqual(calls[1].args, ["install", "npm:@scope/pkg@1.2.3", "-l"]);
	assert.equal(calls[1].cwd, "/project");
	await manager.updateExtension("npm:@scope/pkg");
	await manager.updateExtensions();
	for (const { env } of calls.slice(1)) {
		assert.equal(env.npm_config_registry, mirror);
		assert.equal(env.npm_config_cache, "cached");
		assert.ok(!Object.values(env).includes("private"));
		assert.ok(env.npm_config_userconfig && env.npm_config_globalconfig !== env.npm_config_userconfig);
	}
	await manager.install("git:github.com/owner/pkg");
	await manager.updateExtension("file:local");
	for (const { env } of calls.slice(4)) assert.deepEqual(env, base);
	await manager.checkPiUpdate();
	assert.deepEqual(calls.at(-1).args.slice(-2), ["--registry", npm]);
	assert.deepEqual(calls.at(-1).env, base);
});

test("one version lookup per tracking spec, local versions by scope, cache expiry and manual refresh", async () => {
	const { manager, settings, views, advance } = harness();
	await manager.list(false);
	assert.equal(views().length, 0);
	const [result] = await Promise.all([manager.list(true), manager.list(true)]);
	assert.deepEqual(Array.from(result.extensions, (item) => item.hasUpdate), [true, undefined, undefined, undefined, false]);
	assert.deepEqual(views()[0].args.slice(-5), ["view", "@scope/pkg", "version", "--registry", npm]);
	await manager.list(true);
	assert.equal(views().length, 1);
	await manager.list(true, true);
	assert.equal(views().length, 2);
	advance(10 * 60_000);
	await manager.list(true);
	assert.equal(views().length, 3);
	settings.pluginRegistry = "npmmirror";
	const next = await manager.list(true);
	assert.equal(next.extensions.at(-1).hasUpdate, true);
	assert.equal(views().length, 4);
	assert.equal(views().at(-1).args.at(-1), mirror);
	assert.ok(!Object.values(views().at(-1).env).includes("private"));
});

test("a registry switch during a scan cannot return or cache stale results, including with external npm", async () => {
	const { manager, settings, views } = harness(false);
	const old = manager.list(true);
	settings.pluginRegistry = "npmmirror";
	const current = manager.list(true);
	for (const result of await Promise.all([old, current])) assert.equal(result.extensions[0].latestVersion, "3.0.0");
	await manager.list(true);
	assert.equal(views().filter((call) => call.args.at(-1) === mirror).length, 1);
	assert.ok(views().every((call) => call.command === "custom-npm"));
});

test("a successful CLI exit must still reach the selected version", async () => {
	for (const [installed, failed] of [["1.0.0", true], ["1.5.0", true], ["2.0.0-beta.1", true], ["2.0.0", false], ["2.1.0", false]]) {
		const { manager } = harness();
		let currentVersion = "1.0.0";
		manager.list = async () => ({ extensions: [{ source: "npm:fixture", scope: "user", currentVersion }] });
		manager.updateExtension = async () => {
			currentVersion = installed;
			return { command: "update", output: "", updated: true };
		};
		const result = await manager.updateCheckedExtension("npm:fixture", "2.0.0");
		assert.equal(result.failed, failed, installed);
		assert.equal(result.installedVersion, installed);
		assert.equal(result.updated, !failed);
	}
});
