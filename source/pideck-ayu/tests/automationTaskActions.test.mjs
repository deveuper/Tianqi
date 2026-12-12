import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const i18n = loadTsCommonJs("src/renderer/src/i18n.ts");
i18n.setI18nLocale("zh-CN");
const task = { id: "a", projectId: "p", name: "Example", prompt: "Fixture", enabled: true, schedule: { type: "cron", expression: "0 9 * * 1-5" } };

// Keep hook values across renders and call the real handlers twice before rendering disabled controls.
function fixture(automation, component = "AutomationTaskList") {
	const notices = [];
	const active = [];
	const state = [];
	let index;
	const react = {
		useRef: (initial) => (state[index++] ??= { current: initial }),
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
		useMemo: (fn) => fn(),
		useEffect: (fn) => {
			if (!state[index++]) {
				state[index - 1] = true;
				fn();
			}
		},
	};
	const ui = new Proxy({}, { get: (_, key) => key });
	const stubs = {
		react,
		jotai: { useAtomValue: (value) => value },
		"lucide-react": ui,
		"../../atoms/automation-atoms": { automationTasksAtom: [task, { ...task, id: "b" }], automationRunsAtom: active, automationActiveRunsAtom: active },
		"../../atoms/project-atoms": { projectInventoryAtom: [{ id: "p", name: "Project" }] },
		"../../atoms": { dshRuntimeStatusAtom: {} },
		"../../../../shared/types/dshRuntime": { dshSendBlockReason: () => null },
		"../../desktopApi": { desktopApi: { automation: { previewCron: async () => ({ valid: true, nextRuns: [1] }), ...automation }, settings: { get: async () => ({}) } } },
		"../../i18n": i18n,
		"../../utils/notice": { showNotice: (...args) => notices.push(args) },
		"../../hooks/useBackendModelCatalog": { useBackendModelCatalog: () => ({ models: [] }) },
		"../session/sessionPickerOptions": { THINKING_LEVELS: [] },
		"../session/ComposerComponents": ui,
		"./CronScheduleBuilder": ui,
	};
	for (const name of ["badge", "button", "alert-dialog", "switch", "table", "input", "textarea", "label", "select"]) stubs["../ui-shadcn/" + name] = ui;
	const render = loadTsCommonJs("src/renderer/src/components/automation/" + component + ".tsx", { stubs })[component];
	function find(type, match = () => true) {
		index = 0;
		const nodes = [];
		function visit(node) {
			if (Array.isArray(node)) node.forEach(visit);
			else if (node?.props) {
				if (node.type === type && match(node.props)) nodes.push(node.props);
				visit(node.props.children);
			}
		}
		visit(render({ task, onSave: () => {} }));
		return nodes;
	}
	return { find, active, notices, run: () => find("Button", (p) => p["aria-label"] === "立即执行一次") };
}

test("manual requests are single-flight per task and an accepted request is not a completion", async () => {
	const deferred = Promise.withResolvers();
	let count = 0;
	const { run, notices, active, find } = fixture({
		runNow: () => {
			count++;
			return deferred.promise;
		},
	});
	const click = run()[0].onClick;
	const first = click();
	await click();
	assert.equal(count, 1);
	assert.equal(run()[0]["aria-busy"], true);
	assert.equal(run()[1].disabled, false);
	deferred.resolve({ status: "queued" });
	await Promise.resolve();
	await click();
	assert.equal(count, 1);
	assert.match(notices[0][0], /已提交执行请求/);
	active.push({ taskId: "a", status: "queued" });
	await first;
	assert.equal(run()[0].disabled, true);
	assert.equal(find("Badge")[0].children, "排队中");
	await run()[0].onClick();
	assert.equal(count, 1);
});

test("run errors allow retry and skipped runs never report success", async () => {
	let count = 0;
	const { run, notices } = fixture({
		runNow: async () => {
			if (!count++) throw new Error("unavailable");
			return { status: "skipped", skippedReason: "task-already-running" };
		},
	});
	await run()[0].onClick();
	assert.equal(notices[0][2], "error");
	assert.equal(run()[0].disabled, false);
	await run()[0].onClick();
	assert.match(notices[1][0], /已跳过/);
	assert.equal(notices[1][2], "warning");
});

test("toggle and delete block repeated input, including dialog cancellation during deletion", async () => {
	const calls = [];
	const { find, notices } = fixture({
		updateTask: async () => {
			calls.push("toggle");
			return { enabled: false };
		},
		deleteTask: async () => {
			calls.push("delete");
			throw new Error("locked");
		},
	});
	const toggle = find("Switch")[0].onCheckedChange;
	const change = toggle(false);
	assert.equal(find("Switch")[0].disabled, true);
	await Promise.all([change, toggle(false)]);
	assert.equal(notices[0][0], "已暂停");
	find("Button", (p) => p["aria-label"] === "删除任务")[0].onClick();
	const confirm = find("Button", (p) => p.variant === "destructive")[0].onClick;
	const deletion = confirm();
	find("AlertDialog")[0].onOpenChange(false);
	assert.equal(find("AlertDialogCancel")[0].disabled, true);
	await Promise.all([deletion, confirm()]);
	assert.match(find("p", (p) => p.role === "alert")[0].children, /locked/);
	assert.equal(find("AlertDialogCancel")[0].disabled, false);
	assert.deepEqual(calls, ["toggle", "delete"]);
});

test("editor prevents repeat submits and keeps the failed draft available for retry", async () => {
	let count = 0;
	const { find } = fixture(
		{
			updateTask: async () => {
				count++;
				throw new Error("offline");
			},
		},
		"AutomationTaskEditor",
	);
	find("form");
	await Promise.resolve();
	const submit = find("form")[0].onSubmit;
	const event = { preventDefault() {} };
	const first = submit(event);
	assert.equal(find("Button", (p) => p.type === "submit")[0].loading, true);
	await Promise.all([first, submit(event)]);
	assert.equal(count, 1);
	assert.match(find("p", (p) => p.role === "alert")[0].children, /offline/);
	assert.equal(find("Button", (p) => p.type === "submit")[0].disabled, false);
});
