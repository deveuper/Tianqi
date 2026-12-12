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
