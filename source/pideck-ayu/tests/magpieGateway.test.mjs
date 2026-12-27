import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { PROVIDER_PRESETS, MAGPIE_URL, MAGPIE_CLIENT, presetGatewayKey } = loadTsCommonJs("src/shared/providerPresets.ts");
const { parseProviderModelsResponse } = loadTsCommonJs("src/main/config/parseProviderModels.ts");
const parse = (entry) => parseProviderModelsResponse({data:[{id:"group", ...entry}]})[0];

test("Magpie local preset uses loopback only and does not carry another provider key", () => {
	const rows = PROVIDER_PRESETS.filter(row=>row.id==="magpie");
	assert.equal(rows.length,1);
	assert.equal(rows[0].baseUrl,"http://127.0.0.1:3425/v1");
	assert.equal(rows[0].api,"openai-completions");
	assert.equal(presetGatewayKey("other","https://example.com",MAGPIE_URL),MAGPIE_CLIENT);
	assert.equal(presetGatewayKey("custom",MAGPIE_URL,"https://example.com"),"");
	assert.equal(presetGatewayKey("custom",MAGPIE_URL,MAGPIE_URL),"custom");
	assert.equal(presetGatewayKey("draft","","https://example.com"),"draft");
});

test("Magpie effort objects do not fabricate a middle level or a maximum", () => {
	const row=parse({id:"site/deepseek-v4",display_name:"DeepSeek",supported_reasoning_levels:[{effort:"high"},{effort:"xhigh"}],modalities:["text","image"],context_window:65536,max_output_tokens:4096});
	assert.equal(row.id,"site/deepseek-v4");
	assert.equal(row.name,"DeepSeek");
	assert.equal(row.reasoning,true);
	assert.deepEqual([...row.input],["text","image"]);
	assert.equal(row.contextWindow,65536);
	assert.equal(row.maxTokens,4096);
	assert.equal(row.thinkingLevelMap.medium,null);
	assert.equal(row.thinkingLevelMap.max,null);
	assert.equal(row.thinkingLevelMap.xhigh,"xhigh");
});

test("plain names and malformed fallback preserve max vs xhigh", () => {
	const row=parse({supported_reasoning_levels:[null,{}],reasoning_levels:["low","high","max"]});
	assert.equal(row.thinkingLevelMap.max,"max");
	assert.equal(row.thinkingLevelMap.medium,null);
	assert.equal(row.thinkingLevelMap.xhigh,null);
	assert.equal(parse({supported_reasoning_levels:[{effort:"unrecognized"}]}).thinkingLevelMap,undefined);
	assert.equal(parse({reasoning:false,reasoning_levels:["medium"]}).reasoning,false);
	assert.equal(parse({supported_reasoning_efforts:["low"],reasoning_levels:["max"]}).thinkingLevelMap.max,null);
});

test("route names and provider-qualified IDs remain distinct when display names coincide", () => {
	const rows=parseProviderModelsResponse({data:["team","one/model","two/model","one/model"].map(id=>({id,name:"Model"}))});
	assert.deepEqual([...rows.map(i=>i.id)].sort(),["one/model","team","two/model"]);
});
