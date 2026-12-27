import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";
import { mimoThinkingPayload } from "../packages/piagent-subagents/moaProviderCompat.mjs";

const { PROVIDER_PRESETS, resolveProviderApiKeyUrl } = loadTsCommonJs("src/shared/providerPresets.ts");
const { prepareModelsForSave } = loadTsCommonJs("src/renderer/src/config/modelsUtils.ts");
const { buildProviderConfigFromDraft } = loadTsCommonJs("src/renderer/src/config/addProviderDraft.ts");
const api = "openai-completions";
const chat = PROVIDER_PRESETS.filter((item) => item.icon === "xiaomimimo" && item.api === api);
const models = [{ id: "mimo-v2.5-pro", reasoning: true }];

function probe(preset, overrides = {}) {
	return buildProviderConfigFromDraft({
		name: preset.id, baseUrl: preset.baseUrl, api, apiKey: "", userAgent: "", models,
		compat: { supportsDeveloperRole: false, ...preset.compat }, ...overrides,
	});
}

test("MiMo Chat presets cover the official clusters and match the offline models", () => {
	const { entries } = JSON.parse(readFileSync("resources/pi-ai-catalog.json", "utf8"));
	assert.deepEqual(Array.from(chat, (p) => new URL(p.baseUrl).hostname).sort(),
		["api", "token-plan-ams", "token-plan-cn", "token-plan-sgp"].map(prefix => prefix + ".xiaomimimo.com"));
	for (const preset of chat) {
		const { baseUrl } = preset;
		assert.match(resolveProviderApiKeyUrl(baseUrl), baseUrl.includes("token-plan-") ? /\/console\/plan-manage$/ : /\/console\/api-keys$/);
		for (const id of ["mimo-v2.5", "mimo-v2.5-pro"]) {
			const model = entries.find(item => item.baseUrl === baseUrl && item.api === api && item.id === id);
			assert.equal(model?.reasoning, true);
			assert.deepEqual(model.input, id === "mimo-v2.5" ? ["text", "image"] : ["text"]);
		}
	}
});

test("MiMo probes and saves replay reasoning without inventing effort levels or changing explicit choices", () => {
	for (const preset of chat) {
		const provider = { api: "openai-chat-completions", baseUrl: preset.baseUrl + "/", models };
		const saved = prepareModelsForSave({ providers: { renamed: provider } }).providers.renamed;
		for (const config of [probe(preset), saved]) {
			assert.equal(config.compat.thinkingFormat, "deepseek");
			assert.equal(config.compat.requiresReasoningContentOnAssistantMessages, true);
			assert.equal(config.compat.supportsReasoningEffort, undefined);
			assert.equal(config.models[0].thinkingLevelMap, undefined);
		}
		assert.equal(provider.compat, undefined);
		const compat = { supportsDeveloperRole: false, thinkingFormat: "openai", requiresReasoningContentOnAssistantMessages: false };
		assert.deepEqual({ ...probe(preset, { compat }).compat }, compat);
		assert.deepEqual(mimoThinkingPayload({ ...models[0], api, baseUrl: provider.baseUrl }, {}, "off").thinking, { type: "disabled" });
	}
});

test("editing a MiMo preset into a relay or Responses endpoint leaves Chat fields unset", () => {
	for (const overrides of [
		{ api: "openai-responses" }, { api: "anthropic-messages" },
		...["https://relay.example/v1", "https://token-plan-sgp.xiaomimimo.com.example/v1", "https://token-plan-uk.xiaomimimo.com/v1",
			"https://api.xiaomimimo.com/v1?via=proxy", "https://api.xiaomimimo.com/v1#proxy", "https://api.xiaomimimo.com/v2",
			"http://api.xiaomimimo.com/v1", "https://user@api.xiaomimimo.com/v1", "https://api.xiaomimimo.com:8443/v1"].map(baseUrl => ({ baseUrl })),
	]) {
		const draft = probe(chat[0], overrides);
		const saved = prepareModelsForSave({ providers: { xiaomimimo: draft } }).providers.xiaomimimo;
		for (const config of [draft, saved]) {
			assert.equal(config.compat?.thinkingFormat, undefined);
			assert.equal(config.compat?.requiresReasoningContentOnAssistantMessages, undefined);
		}
		assert.equal(mimoThinkingPayload({ ...models[0], api: draft.api, baseUrl: draft.baseUrl }, {}, "off"), undefined);
	}
});
