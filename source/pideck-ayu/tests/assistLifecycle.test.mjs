import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";

test("questions are isolated even when IDs are reused by another session, runtime or agent", () => {
	const { questionKey } = loadTsCommonJs("src/renderer/src/web/webEfficiency.ts");
	const original = { sessionId: "a", agentId: "b", runtimeGeneration: 2, requestId: "r" };
	const keys = [original, undefined, ...Object.keys(original).map(key => ({...original,[key]:key}))].map(questionKey);
	assert.equal(new Set(keys).size, 6);
	assert.equal(questionKey(original), questionKey({...original, title:"updated"}));
});

test("clearing body search releases snippets and late results cannot cross project scopes", async () => {
	const host = quickMessageHookHost();
	const requests = [];
	const window = { setTimeout(cb) { cb(); }, clearTimeout() {} };
	const { useCatalogConversationSearch } = loadTsCommonJs("src/renderer/src/hooks/useCatalogConversationSearch.ts",{
		globals:{window}, stubs:{ react:host.react, "../desktopApi":{ desktopApi:{sessions:{
			searchConversationBodies:() => new Promise(resolve => requests.push(resolve)),
		}}}},
	});
	const render = (q, scope='["demo"]') => host.render(()=>useCatalogConversationSearch(q,scope));
	render("first");
	requests[0]({matches:["retained"]});
	await Promise.resolve();
	assert.equal(render("first").result.matches[0],"retained");
	render("");
	assert.equal(render("first").result,undefined);
	render("first",'["other"]');
	requests[1]({matches:["stale"]});
	await Promise.resolve();
	assert.equal(render("first",'["other"]').result,undefined);
	requests[2]({matches:["fresh"]});
	await Promise.resolve();
	assert.equal(render("first",'["other"]').result.matches[0],"fresh");
	host.unmount();
});
