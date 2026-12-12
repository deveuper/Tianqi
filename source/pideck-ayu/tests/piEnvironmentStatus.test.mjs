import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const i18n = loadTsCommonJs("src/renderer/src/i18n.ts");
i18n.setI18nLocale("zh-CN");

function fixture(overrides = {}) {
	const state = [];
	let index;
	const { UpdatesTab } = loadTsCommonJs("src/renderer/src/components/app/settings/UpdatesTab.tsx", {
		stubs: {
			react: {
				useState(initial) {
					const slot = index++;
					if (!(slot in state)) state[slot] = initial;
					return [
						state[slot],
						(value) => {
							state[slot] = value;
						},
					];
				},
			},
			"../../../desktopApi": {},
			jotai: { useAtomValue: () => null },
			"../../../atoms/update-atoms": {},
			"../../../i18n": i18n,
			"../../ui-shadcn/button": { Button: "button" },
			"./SettingsStorageTab": { SettingsSection: "section" },
			"./AppUpdateCard": { AppUpdateCard: "article" },
			"./ResourceUpdatesPanel": { ResourceUpdatesPanel: "resources" },
			"./SettingRows": { SettingSwitchRow: "label" },
			"./UpdateSourceSetting": { UpdateSourceSetting: "label" },
		},
	});
	const props = {
		appInfo: { version: "1.0.34", managedDistribution: true, piVersion: "1.7.0" },
		draft: { piEnvironmentChecked: true },
		piStatus: null,
		piUpdateCheck: { currentVersion: "0.87.1", hasUpdate: true },
		...overrides,
	};
	return (patch = {}) => {
		index = 0;
		const nodes = [];
		function visit(node) {
			if (Array.isArray(node)) node.forEach(visit);
			else if (node?.props) {
				nodes.push(node);
				visit(node.props.children);
			}
		}
		visit(UpdatesTab({ ...props, ...patch }));
		return {
			label: nodes.find((node) => node.type === "span" && node.props["aria-live"])?.props.children,
			button: (name) => nodes.find((node) => node.type === "button" && node.props.children === name)?.props,
			text: nodes.map((node) => node.props.children).filter((value) => typeof value === "string"),
		};
	};
}

test("a managed version without a cached CLI probe is informative but cannot enable installation", () => {
	const render = fixture();
	assert.equal(render().label, "内核版本 1.7.0 · 尚未检测 CLI 环境");
	assert.equal(render().button("更新 Pi").disabled, true);
	assert.equal(render({ appInfo: { managedDistribution: true } }).label, "尚未检测 CLI 环境");
	assert.equal(render({ appInfo: { managedDistribution: false, piVersion: "1.7.0" } }).label, "尚未检测 CLI 环境");
	assert.equal(render({ piStatus: { installed: true, version: "1.8.0" } }).label, "内核版本 1.7.0 · 上次检测到 CLI 1.8.0");
});

test("restoring piInstall from settings reuses the cached CLI result without probing on open", () => {
	let piStatus = null;
	const { usePiUpdate } = loadTsCommonJs("src/renderer/src/hooks/usePiUpdate.ts", {
		stubs: {
			react: {
				useState: (initial) => [
					initial,
					(value) => {
						piStatus = value;
					},
				],
				useCallback: (callback) => callback,
				useEffect: (effect) => effect(),
				useRef: (value) => ({ current: value }),
			},
			jotai: { useSetAtom: () => () => {} },
			"../atoms": {},
			"../i18n": i18n,
		},
	});
	const settings = { piEnvironmentChecked: true, piInstall: { command: "pi.cmd", version: "1.7.0" } };
	usePiUpdate({ settings, api: { pi: { onUpdateProgress() {} } } });
	assert.equal(piStatus?.command, "pi.cmd");
	assert.equal(fixture({ draft: settings, piStatus })().label, "已找到 1.7.0");
});

test("missing CLI, WSL and custom path failures take precedence over version metadata", () => {
	const render = fixture();
	for (const draft of [{ wslEnabled: true }, { customPiPath: "D:/example/pi.cmd" }]) {
		assert.equal(render({ draft }).label, "尚未检测 CLI 环境");
		const failed = render({ draft, piStatus: { installed: false, error: "probe failed" } });
		assert.equal(failed.label, "未检测到 pi CLI");
		assert.ok(failed.text.includes("probe failed"));
		assert.equal(failed.button("更新 Pi").disabled, true);
	}
});

test("source drafts hide the previous result without changing the saved source or keeping the old modal path", () => {
	const { piEnvironmentView } = loadTsCommonJs("src/renderer/src/components/app/settings/piEnvironmentLabel.ts", { stubs: { "../../../i18n": i18n } });
	const render = fixture();
	const opened = { customPiPath: "D:/pi.cmd", wslEnabled: false };
	const saved = {
		settings: { ...opened, customPiPath: "" },
		customPiPath: "",
		appInfo: { managedDistribution: true, piVersion: "1.7.0" },
		piStatus: { installed: true, version: "1.7.0" },
	};
	const pending = render(piEnvironmentView(saved, { ...opened, wslEnabled: true }));
	assert.equal(pending.label, "尚未检测 CLI 环境");
	assert.equal(pending.button("更新 Pi").disabled, true);
	assert.equal(render(piEnvironmentView({ ...saved, customPiPath: "D:/new.cmd" }, opened)).label, "尚未检测 CLI 环境");
	assert.equal(render(piEnvironmentView(saved, opened)).label, "已找到 1.7.0");
	assert.equal(render(piEnvironmentView({ ...saved, piStatus: null }, opened)).label, "内核版本 1.7.0 · 尚未检测 CLI 环境");
	assert.equal(opened.customPiPath, "D:/pi.cmd");
	assert.equal(saved.settings.wslEnabled, false);
});

test("a legacy external path is not shown as healthy when the managed runtime rejects it", () => {
	const { piEnvironmentView } = loadTsCommonJs("src/renderer/src/components/app/settings/piEnvironmentLabel.ts", { stubs: { "../../../i18n": i18n } });
	const settings = { customPiPath: "D:/old/pi.cmd", wslEnabled: false };
	const cached = { installed: true, version: "2.4.1", command: settings.customPiPath };
	const input = { settings, customPiPath: settings.customPiPath, appInfo: { managedDistribution: true }, piStatus: cached };
	assert.equal(piEnvironmentView(input, settings).piStatus, null);
	const failure = { installed: false, error: "unsupported" };
	assert.equal(piEnvironmentView({ ...input, piStatus: failure }, settings).piStatus, failure);
	assert.equal(piEnvironmentView({ ...input, appInfo: { managedDistribution: false } }, settings).piStatus, cached);
});

function piUpdateFixture(api, options = {}) {
	const state = [];
	let index;
	const { usePiUpdate } = loadTsCommonJs("src/renderer/src/hooks/usePiUpdate.ts", {
		stubs: {
			react: {
				useState(initial) {
					const key = index++;
					if (!(key in state)) state[key] = initial;
					return [
						state[key],
						(value) => {
							state[key] = value;
						},
					];
				},
				useRef: (initial) => (state[index++] ??= { current: initial }),
				useCallback: (fn) => fn,
				useEffect: (effect) => effect(),
			},
			jotai: { useSetAtom: () => () => {} },
			"../atoms": {},
			"../i18n": i18n,
		},
	});
	return () => {
		index = 0;
		return usePiUpdate({ settings: {}, api, ...options });
	};
}

test("a late CLI check cannot replace a new source or persist an obsolete installation", async () => {
	const slow = Promise.withResolvers();
	const switched = Promise.withResolvers();
	const current = { installed: true, command: "managed", version: "1.7.0" };
	const stale = { installed: false, superseded: true, searchedDirs: [] };
	const requests = [slow.promise, switched.promise, Promise.resolve(current), Promise.resolve(stale), Promise.resolve(stale)];
	const writes = [];
	const api = {
		pi: { check: () => requests.shift(), onUpdateProgress() {} },
		settings: { update: async (patch) => writes.push(patch) },
	};
	const render = piUpdateFixture(api);
	const first = render().checkPiInstallInline();
	const second = render().refreshPiSource();
	await render().refreshPiSource();
	switched.resolve({ installed: false, error: "old WSL" });
	slow.resolve({ installed: true, version: "0.87.1", command: "custom" });
	await Promise.all([first, second]);
	assert.equal(render().piStatus, current);
	assert.equal(render().piChecking, false);
	await render().checkPiInstallInline();
	assert.equal(render().environmentDialog, false);
	await render().checkPiInstall("startup");
	assert.equal(render().environmentDialog, false);
	assert.equal(render().piStatus, current);
	assert.deepEqual(writes, []);
});

test("old update notices and failures cannot reappear after the saved Pi source changes", async () => {
	const notices = [];
	for (const failure of [false, true]) {
		const pending = Promise.withResolvers();
		const render = piUpdateFixture({ pi: { onUpdateProgress() {}, checkUpdate: () => pending.promise, check: async () => ({ installed: true, version: "1.7.0" }) } }, { showToast: (message) => notices.push(message) });
		const check = render().checkPiCliUpdate();
		await render().refreshPiSource();
		if (failure) pending.reject(new Error("old source unavailable"));
		else pending.resolve({ hasUpdate: true, currentVersion: "0.87.1", latestVersion: "1.7.0" });
		await check;
		assert.equal(render().piUpdateCheck, null);
		assert.equal(render().piUpdateChecking, false);
	}
	assert.deepEqual(notices, []);
});

test("a successful source switch dismisses a superseded startup dialog", async () => {
	const old = Promise.withResolvers();
	const checks = [old.promise, Promise.resolve({ installed: true, version: "1.7.0" })];
	const render = piUpdateFixture({ pi: { onUpdateProgress() {}, check: () => checks.shift() } });
	const startup = render().checkPiInstall("startup");
	assert.equal(render().environmentDialog, true);
	await render().refreshPiSource();
	old.resolve({ installed: false, superseded: true });
	await startup;
	assert.equal(render().environmentDialog, false);
	assert.equal(render().piStatus.version, "1.7.0");
});

test("explicit checks wait for WSL settings, recover after errors and never request an update", async () => {
	const calls = [];
	const render = fixture({
		onEnsureWslSettingsSaved: async () => {
			calls.push("save");
			return true;
		},
		onCheckPi: async () => {
			calls.push("probe");
			throw new Error("IPC unavailable");
		},
		onCheckPiUpdate: () => calls.push("network"),
		onUpdatePi: () => calls.push("update"),
	});
	const initial = render();
	assert.deepEqual(calls, []);
	const first = initial.button("检测环境").onClick();
	assert.equal(render().button("检测中...").disabled, true);
	assert.equal(render().button("检查 Pi 更新").disabled, true);
	await first;
	assert.ok(render().text.some((text) => text.includes("IPC unavailable")));
	const retry = render({
		onCheckPi: async () => {
			calls.push("retry");
		},
	});
	assert.equal(retry.button("检测环境").disabled, false);
	await retry.button("检测环境").onClick();
	const success = render({ piStatus: { installed: true, version: "1.7.0" } });
	assert.equal(success.label, "已找到 1.7.0");
	assert.ok(!success.text.some((text) => text.includes("IPC unavailable")));
	await render({ onEnsureWslSettingsSaved: async () => false })
		.button("检测环境")
		.onClick();
	assert.deepEqual(calls, ["save", "probe", "save", "retry"]);
	assert.equal(render({ piUpdating: true }).button("检测环境").disabled, true);
	assert.equal(render({ piUpdateChecking: true }).button("检测环境").disabled, true);
	assert.equal(render({ piChecking: true }).button("检测中...").disabled, true);
});
