import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

const web = "src/renderer/src/web/";
function browser(path, storage = new Map()) {
	const window = new EventTarget();
	window.location = new URL(path, "http://phone.test");
	window.history = {
		state: { page: 1 },
		replaceState(state, _, href) {
			assert.equal(state, this.state);
			window.location = new URL(href);
		},
	};
	window.sessionStorage = {
		getItem: (key) => storage.get(key) ?? null,
		setItem: (key, value) => storage.set(key, value),
		removeItem: (key) => storage.delete(key),
	};
	return window;
}
const auth = (window, fetch) => loadTsCommonJs(web + "webAuth.ts", { globals: { window, fetch, Headers } });

test("fragment wins over a legacy query, both are scrubbed, only this tab keeps access", () => {
	const tab = new Map();
	const window = browser("/?lang=zh&token=old#token=fresh&tab=1", tab);
	const api = auth(window);
	assert.equal(window.location.href, "http://phone.test/?lang=zh#tab=1");
	assert.equal(api.getWebAuthHeaders().authorization, "Bearer fresh");
	assert.equal(auth(browser("/", tab)).getWebAuthHeaders().authorization, "Bearer fresh");
	assert.equal(auth(browser("/")).getWebAuthHeaders().authorization, undefined);
	assert.equal(auth(undefined).getWebAuthHeaders().authorization, undefined);
	assert.equal(auth(browser("file:///desktop.html#token=unused")).getWebAuthHeaders().authorization, undefined);
});

test("legacy URLs and restricted storage work in memory without reading or writing localStorage", async () => {
	const window = browser("/?token=old#section");
	let touched = false;
	Object.defineProperty(window, "localStorage", { get() { touched = true; throw Error("blocked"); } });
	Object.defineProperty(window, "sessionStorage", { get() { throw Error("blocked"); } });
	const api = auth(window, async (path, { headers }) => {
		assert.equal(path, "/api/state");
		assert.equal(headers.get("authorization"), "Bearer old");
		assert.equal(headers.get("content-type"), "application/json");
		return new Response("{}");
	});
	await api.apiFetch("/api/state", { headers: { "content-type": "application/json" } });
	assert.equal(window.location.href, "http://phone.test/#section");
	assert.equal(touched, false);
});

test("401 removes the invalid token, a new scan reconnects and a late old 401 cannot log it out", async () => {
	const tab = new Map();
	const window = browser("/#token=a", tab);
	const delayed = Promise.withResolvers();
	const api = auth(window, async (path) => path === "/api/state" ? delayed.promise : new Response(null, { status: 401 }));
	const states = [];
	const stop = api.watchWebAuth((required) => states.push(required));
	const stale = api.apiFetch("/api/state");
	await api.apiFetch("/api/chat");
	assert.equal(tab.size, 0);
	assert.equal(api.getWebAuthHeaders().authorization, undefined);
	window.location.hash = "token=b";
	window.dispatchEvent(new Event("hashchange"));
	delayed.resolve(new Response(null, { status: 401 }));
	await stale;
	assert.equal(window.location.hash, "");
	assert.equal(api.getWebAuthHeaders().authorization, "Bearer b");
	assert.deepEqual(states, [false, true, false]);
	stop();
});

test("old pagination cannot replace the new session or overwrite a fresh submission", async () => {
	const host = quickMessageHookHost();
	let visible = [];
	let finish;
	const setMessages = rows => { visible = rows; };
	const stubs = {
		react: host.react,
		"@/i18n": { t: key => key },
		"../../../shared/modelDisplayName": {},
		"./webViewport": { trackWebViewport() {} },
		"./webAuth": { watchWebAuth() {} },
		"./webApi": {
			chatMessagesToUiMessages: rows => rows,
			fetchMessagePage: async (id, cursor) => cursor
				? new Promise(resolve => { finish = () => resolve({ messages: ["old"], nextBefore: null, total: 2 }); })
				: { messages: [id], nextBefore: 1, total: 2 },
			fetchModels: async () => [],
			fetchState: async () => ({ projects: [], sessions: [{ id: "a" }, { id: "b" }], runtimes: [] }),
		},
		ai: { generateId: () => "new", DefaultChatTransport: class {} },
		"@ai-sdk/react": { useChat: () => ({ messages: [], setMessages, sendMessage() { visible = ["sent"]; } }) },
	};
	for (const name of ["WebSidebar", "WebHeader", "WebComposer", "WebTimeline", "WebDshToolsPanel"]) stubs["./" + name] = { [name]: name };
	const { WebChatApp } = loadTsCommonJs(web + "WebChatApp.tsx", { stubs, globals: { setInterval() {}, clearInterval() {} } });
	const render = () => host.render(WebChatApp).props.children;
	const pane = () => render()[1].props.children;
	const select = async (id) => {
		render()[0].props.onSelectSession(id);
		render();
		await new Promise(resolve => setImmediate(resolve));
	};
	await select("a");
	pane().find(el => el?.type === "WebTimeline").props.onLoadMore();
	await select("b");
	finish();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(visible, ["b"]);
	pane().find(el => el?.type === "WebTimeline").props.onLoadMore();
	pane().at(-1).props.onSend({ text: "new" });
	finish();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(visible, ["sent"]);
	host.unmount();
});

test("the chat transport retains a refused message, displays a scan prompt, then accepts a manual retry", async () => {
	const host = quickMessageHookHost();
	const window = browser("/#token=expired");
	const calls = [];
	const fetch = async (path, { headers }) => {
		if (path !== "/api/chat") return Response.json({ projects: [], sessions: [{ id: "chat" }], runtimes: [], messages: [] });
		const bearer = headers.get("authorization");
		calls.push(bearer);
		return new Response(null, { status: bearer === "Bearer fresh" ? 200 : 401 });
	};
	let request;
	let visible = [{ id: "old" }];
	const stubs = {
		react: host.react,
		"@/i18n": { t: (key) => key },
		"../../../shared/modelDisplayName": {},
		"./webViewport": { trackWebViewport() {} },
		ai: { generateId: () => "new", DefaultChatTransport: class { constructor(options) { Object.assign(this, options); } } },
		"@ai-sdk/react": { useChat: ({ transport }) => ({
			messages: [], setMessages(update) { if (typeof update === "function") visible = update(visible); },
			sendMessage(message) { visible.push(message); request = transport.fetch(transport.api, { method: "POST" }); },
		}) },
	};
	for (const name of ["WebSidebar", "WebHeader", "WebComposer", "WebTimeline", "WebDshToolsPanel"]) stubs["./" + name] = { [name]: name };
	const { WebChatApp } = loadTsCommonJs(web + "WebChatApp.tsx", {
		stubs, globals: { window, fetch, Headers, setInterval() {}, clearInterval() {} },
	});
	const render = () => host.render(WebChatApp).props.children;
	const pane = () => render()[1].props.children;
	let accepted = 0;
	const message = { text: "草稿", onAccepted: () => ++accepted };
	render()[0].props.onSelectSession("chat");
	pane().at(-1).props.onSend(message);
	await request;
	assert.equal(accepted, 0);
	assert.deepEqual(visible.map((message) => message.id), ["old"]);
	assert.equal(pane().find((el) => el?.props?.role === "alert").props.children, "web.reconnectScan");
	assert.equal(pane().at(-1).props.unauthorized, true);
	window.location.hash = "token=fresh";
	window.dispatchEvent(new Event("hashchange"));
	assert.equal(pane().at(-1).props.unauthorized, false);
	assert.deepEqual(calls, ["Bearer expired"]);
	pane().at(-1).props.onSend(message);
	await request;
	assert.deepEqual(calls, ["Bearer expired", "Bearer fresh"]);
	assert.equal(accepted, 1);
	assert.deepEqual(visible.map((message) => message.id), ["old", "new"]);
	host.unmount();
});

test("Chinese candidate confirmation, Safari key 229 and modified Enter do not send or lose the draft", () => {
	const host = quickMessageHookHost();
	const { WebComposer } = loadTsCommonJs(web + "WebComposer.tsx", {
		stubs: { react: host.react, "@/components/ui-shadcn/button": { Button: "button" }, "@/i18n": { t: (key) => key } },
	});
	const sent = [];
	const render = (unauthorized = false) => host.render(() => WebComposer({ unauthorized, onSend: (s) => sent.push(s) })).props.children.props.children[0].props;
	render().onChange({ target: { value: "选词" } });
	const input = render();
	const enter = { key: "Enter", nativeEvent: {}, preventDefault() {} };
	input.onCompositionStart();
	input.onKeyDown(enter);
	input.onCompositionEnd();
	input.onKeyDown({ ...enter, nativeEvent: { isComposing: true } });
	input.onKeyDown({ ...enter, nativeEvent: { keyCode: 229 } });
	input.onKeyDown({ ...enter, shiftKey: true });
	assert.equal(sent.length, 0);
	input.onKeyDown(enter);
	assert.equal(sent[0].text, "选词");
	assert.equal(render(true).value, "选词");
	render(true).onKeyDown(enter);
	assert.equal(sent.length, 1);
	render().onChange({ target: { value: "下一条" } });
	sent[0].onAccepted();
	assert.equal(render().value, "下一条");
	render().onKeyDown(enter);
	sent[1].onAccepted();
	assert.equal(render().value, "");
});

test("the viewport follows the keyboard height and pan, ignores pinch zoom and cleans up on unmount", () => {
	const window = browser("/");
	const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
	window.visualViewport = viewport;
	const values = new Map();
	const documentElement = {
		style: { setProperty: (k, v) => values.set(k, v), removeProperty: (k) => values.delete(k) },
		toggleAttribute: (k, v) => values.set(k, v),
		removeAttribute: (k) => values.delete(k),
	};
	const { trackWebViewport } = loadTsCommonJs(web + "webViewport.ts", { globals: { window, document: { documentElement } } });
	const stop = trackWebViewport();
	assert.equal(values.get("--web-height"), "800px");
	viewport.height = 310;
	viewport.dispatchEvent(new Event("resize"));
	viewport.offsetTop = 95;
	viewport.dispatchEvent(new Event("scroll"));
	assert.equal(values.get("--web-height"), "310px");
	assert.equal(values.get("--web-top"), "95px");
	assert.equal(values.get("data-web-compact"), true);
	viewport.scale = 2;
	viewport.height = 155;
	viewport.dispatchEvent(new Event("resize"));
	assert.equal(values.get("--web-height"), "310px");
	stop();
	viewport.scale = 1;
	window.dispatchEvent(new Event("resize"));
	viewport.dispatchEvent(new Event("scroll"));
	assert.equal(values.size, 0);
});
