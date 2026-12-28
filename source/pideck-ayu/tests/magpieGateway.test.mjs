import assert from "node:assert/strict";
import test from "node:test";
import { quickMessageHookHost } from "./helpers/quickMessageHookHost.mjs";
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

function renderProviderDialog(getModelSpec) {
	const host = quickMessageHookHost();
	const row = parse({ id: "site/model", modalities: ["text", "image"], reasoning_levels: ["high"] });
	const jsx = (type, props) => ({ type, props });
	const config = {
		getProviderCatalog: async () => [],
		fetchModels: async () => ({ success: true, models: [row] }),
		testProvider: async () => ({ success: true }),
	};
	const { AddProviderDialog } = loadTsCommonJs("src/renderer/src/config/AddProviderDialog.tsx", {
		stubs: {
			react: host.react,
			"react/jsx-runtime": { jsx, jsxs: jsx },
			"../i18n": { t: (key) => key },
			"../desktopApi": { desktopApi: { config, projects: { getModelSpec } } },
			"../utils/notice": { showNotice() {} },
			"lucide-react": {},
			"../components/ui-shadcn/button": { Button: "Button" },
			"../components/ui-shadcn/input": { Input: "Input" },
			"../components/ui-shadcn/label": {},
			"../components/ui-shadcn/popover": {},
			"./ConfigShared": {},
			"./CompactModelList": {},
			"./ProviderConnectionForm": { ProviderConnectionForm: "Connection" },
			"./ProviderPresetIcon": {},
			"./ProviderPresetPicker": { ProviderPresetPicker: "Picker" },
			"./FetchedModelCombobox": { FetchedModelCombobox: "Choices" },
			"./ProviderModelDetails": { ProviderModelDetails: "Details" },
		},
	});
	function* elements(node) {
		if (!node?.props) return;
		yield node;
		for (const child of [node.props.children].flat()) yield* elements(child);
	}
	const props = { mode: "add", existingNames: ["magpie"] };
	const find = (type, label) => [...elements(host.render(() => AddProviderDialog(props)))]
		.find((node) => node.type === type && (!label || [node.props.children].flat().includes(label)))?.props;
	return { find, host, row };
}

test("renaming a Magpie provider keeps fetched selections and reviewed capabilities until import", async () => {
	const { find, host, row } = renderProviderDialog();
	find("Picker").onSelect(PROVIDER_PRESETS.find((preset) => preset.id === "magpie"));
	await new Promise(setImmediate);
	find("Button", "config.fetchModels").onClick();
	find("Input").onChange({ target: { value: "magpie-local" } });
	await new Promise(setImmediate);
	find("Choices").onChange([row.id]);
	const details = find("Details");
	details.onChange({ ...details.model, maxTokens: 2048 });
	find("Input").onChange({ target: { value: "magpie-office" } });
	assert.equal(find("Choices")?.value[0], row.id);
	assert.equal(find("Details").model.maxTokens, 2048);
	await find("Button", "config.saveSelectedModels").onClick();
	const saved = find("Details").model;
	assert.equal(saved.maxTokens, 2048);
	assert.equal(saved.thinkingLevelMap.high, "high");
	assert.deepEqual([...saved.input], ["text", "image"]);
	find("Connection").onTest();
	assert.equal(find("Connection").testing, true);
	find("Input").onChange({ target: { value: "magpie-renamed" } });
	await new Promise(setImmediate);
	assert.equal(find("Connection").testing, false);
	assert.equal(find("Connection").testResult, null);
	find("Connection").onChangeBaseUrl("http://localhost:9999/v1");
	assert.equal(find("Choices"), undefined);
	host.unmount();
});

test("renaming a remote provider rejects late detail and import specs while allowing a fresh lookup", async () => {
	const pending = [];
	const { find, host, row } = renderProviderDialog((name) => new Promise((resolve) => pending.push({ name, resolve })));
	find("Picker").onSelect({ id: "old", api: "openai-completions", baseUrl: "https://example.org/v1" });
	await new Promise(setImmediate);
	find("Connection").onChangeApiKey("fixture");
	find("Button", "config.fetchModels").onClick();
	await new Promise(setImmediate);
	find("Choices").onChange([row.id]);
	const saving = find("Button", "config.saveSelectedModels").onClick();
	find("Input").onChange({ target: { value: "new" } });
	assert.equal(find("Choices").value[0], row.id);
	find("Choices").onChange([]);
	find("Choices").onChange([row.id]);
	assert.deepEqual(pending.map(({ name }) => name), ["old", "old", "new"]);
	pending[0].resolve({ maxTokens: 100 });
	pending[1].resolve({ maxTokens: 200 });
	await saving;
	assert.equal(find("Choices").value[0], row.id);
	assert.equal(find("Details").model.maxTokens, undefined);
	pending[2].resolve({ maxTokens: 300 });
	await new Promise(setImmediate);
	assert.equal(find("Details").model.maxTokens, 300);
	host.unmount();
});
