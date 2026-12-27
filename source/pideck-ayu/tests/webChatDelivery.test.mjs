import assert from "node:assert/strict";
import test from "node:test";
import { resolve } from "node:path";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { WebServiceManager } = loadTsCommonJs("src/main/web/WebServiceManager.ts");

async function startWeb(t, accepted) {
	let emit;
	const prompts = [];
	const service = new WebServiceManager({
		subscribePiEvents(handler) {
			emit = handler;
			return () => { emit = undefined; };
		},
		getSessionIdForAgent: (agentId) => agentId === "agent" ? "session" : undefined,
		async sendSessionPrompt(input) {
			prompts.push(input);
			// The entire reply can arrive before the delivery decision resolves.
			emit("agent", { type: "message_start", message: { role: "assistant" } });
			emit("agent", { type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "early reply" } });
			emit("agent", { type: "agent_settled" });
			return accepted ? { accepted: true } : { accepted: false, error: "delivery rejected" };
		},
	});
	t.after(async () => {
		await service.stop();
		assert.equal(emit, undefined);
	});
	// Settings require a fixed port. Bind directly so the OS reserves an ephemeral port atomically.
	await service.start("127.0.0.1", 0);
	const base = `http://127.0.0.1:${service.getStatus().port}`;
	const chat = (origin = base) => fetch(`${base}/api/chat`, {
		method: "POST",
		headers: { Origin: origin, "Content-Type": "application/json" },
		body: JSON.stringify({ id: "session", messageId: "turn", messages: [{ role: "user", content: "draft" }] }),
		signal: AbortSignal.timeout(5000),
	});
	return { service, base, chat, prompts };
}

test("rejected chat returns HTTP 409 without leaking early SSE frames", async (t) => {
	const { chat, prompts } = await startWeb(t, false);
	const response = await chat();
	const body = await response.text();
	assert.equal(prompts.length, 1);
	assert.equal(response.status, 409);
	assert.match(response.headers.get("content-type"), /^application\/json/);
	assert.doesNotMatch(body, /early reply|\[DONE\]/);
});

test("accepted same-origin chat delivers the early text and terminal SSE frame exactly once", async (t) => {
	const { chat, prompts } = await startWeb(t, true);
	const response = await chat();
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type"), /^text\/event-stream/);
	assert.equal(prompts[0].message, "draft");
	const frames = (await response.text()).split("\n").filter((line) => line.startsWith("data: ")).map((line) => line.slice(6));
	assert.equal(frames.pop(), "[DONE]");
	const events = frames.map((frame) => JSON.parse(frame));
	assert.equal(events.at(-1).type, "finish");
	assert.deepEqual(events.filter((event) => event.type === "text-delta").map((event) => event.delta), ["early reply"]);
});

test("cross-origin chat is forbidden before dispatch", async (t) => {
	const { chat, prompts } = await startWeb(t, true);
	const response = await chat("https://other.invalid");
	await response.text();
	assert.equal(response.status, 403);
	assert.equal(prompts.length, 0);
});

test("stop closes an active SSE subscription without waiting for the client", async (t) => {
	const { service, base } = await startWeb(t, true);
	const signal = AbortSignal.timeout(5000);
	const response = await fetch(`${base}/api/sessions/session/stream`, { signal });
	assert.equal(response.status, 200);
	assert.match(response.headers.get("content-type"), /^text\/event-stream/);
	await service.stop();
	assert.equal(signal.aborted, false);
	assert.equal(service.getStatus().running, false);
});

test("mobile HTML must not keep referencing old asset hashes across desktop upgrades", async (t) => {
	const { service, base } = await startWeb(t, true);
	service.rendererRoot = resolve("src/renderer");
	for (const entry of ["/", "/?web=2", "/web.html"]) {
		const response = await fetch(base + entry, { signal: AbortSignal.timeout(5000) });
		assert.equal(response.status, 200);
		assert.match(await response.text(), /web-main/);
		assert.equal(response.headers.get("cache-control"), "no-store");
		assert.equal(response.headers.get("referrer-policy"), "no-referrer");
	}
});
