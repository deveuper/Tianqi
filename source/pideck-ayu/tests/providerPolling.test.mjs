import assert from "node:assert/strict";
import test from "node:test";
import { createStore } from "jotai/vanilla";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

const tick = () => new Promise((resolve) => setImmediate(resolve));
function fixture(initial = {}) {
	let now = 1000;
	let seq = 0;
	const timers = new Map();
	const window = {
		setTimeout(fn, ms) {
			timers.set(++seq, { at: now + ms, fn });
			return seq;
		},
		clearTimeout(id) {
			timers.delete(id);
		},
	};
	const globals = { window, Date: { now: () => now } };
	const store = createStore();
	const atoms = loadTsCommonJs("src/renderer/src/atoms/provider-usage-atoms.ts", { globals });
	const setters = new Map();
	const jotai = {
		useAtomValue: (atom) => store.get(atom),
		useSetAtom(atom) {
			if (!setters.has(atom)) setters.set(atom, (...args) => store.set(atom, ...args));
			return setters.get(atom);
		},
	};
	const config = {
		states: { demo: { enabled: true, intervalMinutes: 1 }, ...initial },
		requests: [],
		reads: 0,
		async listUsageProbeStates() {
			this.reads++;
			return { providers: this.states, errors: [] };
		},
		fetchUsage(provider) {
			return new Promise((resolve, reject) => this.requests.push({ provider, resolve, reject }));
		},
	};
	const host = quickMessageHookHost();
	const hooks = loadTsCommonJs("src/renderer/src/hooks/useProviderUsage.ts", {
		globals,
		stubs: { react: host.react, jotai, "../desktopApi": { desktopApi: { config } }, "../atoms/provider-usage-atoms": atoms },
	});
	const render = (name = "demo") => host.render(() => hooks.useProviderUsageEntry(name));
	return {
		config,
		hooks,
		render,
		timers,
		host,
		advance(ms) {
			now += ms;
			for (const [id, job] of timers) {
				if (job.at > now) continue;
				timers.delete(id);
				job.fn();
			}
		},
		async mount() {
			render();
			await tick();
			render();
		},
	};
}

test("provider balance keeps polling after a successful and a failed request; unmount clears pending work", async () => {
	const h = fixture();
	await h.mount();
	assert.equal(h.config.requests.length, 1);
	h.config.requests[0].resolve({ success: true, intervalMinutes: 1 });
	await tick();
	h.render();
	h.advance(60000);
	assert.equal(h.config.requests.length, 2);
	h.render();
	h.advance(120000);
	assert.equal(h.config.requests.length, 2);
	h.config.requests[1].reject(new Error("offline"));
	await tick();
	assert.equal(h.render().status, "error");
	h.advance(59999);
	assert.equal(h.config.requests.length, 2);
	h.advance(1);
	assert.equal(h.config.requests.length, 3);
	h.host.unmount();
	h.config.requests[2].resolve({ success: true });
	await tick();
	assert.equal(h.timers.size, 0);
});

test("manual refresh shifts the next due time, and a new zero interval cancels the old timer", async () => {
	const h = fixture();
	await h.mount();
	h.config.requests[0].resolve({ success: true, intervalMinutes: 1 });
	await tick();
	h.render();
	h.advance(30000);
	const refresh = h.hooks.useProviderUsageRefresh();
	const reload = h.hooks.useRefreshProviderUsageState();
	refresh("demo");
	refresh("demo");
	assert.equal(h.config.requests.length, 2);
	h.config.requests[1].resolve({ success: true, intervalMinutes: 1 });
	await tick();
	h.render();
	h.advance(30000);
	assert.equal(h.config.requests.length, 2);
	h.config.states = { demo: { enabled: true, intervalMinutes: 0 } };
	await reload("demo");
	h.render();
	h.advance(120000);
	assert.equal(h.config.requests.length, 2);
	h.host.unmount();
});

test("a completed settings request does not re-enable a disabled provider on remount", async () => {
	const h = fixture();
	await h.mount();
	h.config.requests[0].resolve({ success: true });
	await tick();
	h.render();
	h.config.states = { demo: { enabled: false, intervalMinutes: 1 } };
	await h.hooks.useRefreshProviderUsageState()("demo");
	h.render("other");
	await tick();
	h.render();
	await tick();
	h.render();
	h.advance(120000);
	assert.equal(h.config.requests.length, 1);
	assert.equal(h.timers.size, 0);
	h.host.unmount();
});

test("the model picker skips unknown and disabled providers and respects a newly saved zero interval", async () => {
	const h = fixture({ disabled: { enabled: false, intervalMinutes: 1 } });
	await h.mount();
	h.config.requests[0].resolve({ success: true, intervalMinutes: 1 });
	await tick();
	h.config.states = { demo: { enabled: true, intervalMinutes: 0 } };
	await h.hooks.useRefreshProviderUsageState()("demo");
	h.render();
	h.advance(120000);
	h.hooks.useProviderUsageBatchRefresh()(["disabled", "unknown", "demo"]);
	assert.equal(h.config.requests.length, 1);
	h.host.unmount();
});

test("a slow settings response cannot re-enable a provider after a more recent save", async () => {
	const h = fixture();
	let complete;
	h.config.listUsageProbeStates = () =>
		new Promise((resolve) => {
			complete = resolve;
		});
	h.render();
	h.config.listUsageProbeStates = async () => ({ providers: { demo: { enabled: false, intervalMinutes: 1 } }, errors: [] });
	await h.hooks.useRefreshProviderUsageState()("demo");
	complete({ providers: { demo: { enabled: true, intervalMinutes: 1 } }, errors: [] });
	await tick();
	h.render();
	assert.equal(h.config.requests.length, 0);
	h.host.unmount();
});
