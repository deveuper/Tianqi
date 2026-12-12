import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { parseProviderModelsResponse } = loadTsCommonJs("src/main/config/parseProviderModels.ts");

function parse(fields, api) {
	const [row] = parseProviderModelsResponse({ data: [{ id: "demo", ...fields }] }, api);
	return row;
}

test("provider discovery reads explicit completion and output limits without guessing missing capabilities", () => {
	for (const key of ["max_completion_tokens", "maxCompletionTokens", "output_token_limit", "maxOutputTokens"]) {
		const row = parse({ input_token_limit: 65536, [key]: 12000 });
		assert.equal(row.contextWindow, 65536, key);
		assert.equal(row.maxTokens, 12000, key);
		assert.equal(row.thinkingLevelMap, undefined);
	}
	const gemini = parse({ id: "models/g", inputTokenLimit: 65536, outputTokenLimit: 2048 }, "google-generative-ai");
	assert.equal(gemini.id, "g");
	assert.equal(gemini.maxTokens, 2048);
});

test("provider discovery skips impossible limits before considering vendor fallbacks", () => {
	const row = parse({ context_window: 4096, max_output_tokens: 5000, max_completion_tokens: 2500, max_tokens: 2000 });
	assert.equal(row.maxTokens, 2500);
	assert.equal(parse({ max_output_tokens: 42, max_completion_tokens: 10 }).maxTokens, 42);
	assert.equal(parse({ limit: { context: 8192 }, max_tokens: 8193 }).maxTokens, undefined);
	assert.equal(parse({ max_tokens: 0, max_output_tokens: -1, top_provider: { context_length: 8192, max_completion_tokens: 4096 } }).maxTokens, 4096);
	for (const invalid of [0, -2, "2400", 1.5, NaN, 2 ** 60, true]) {
		assert.equal(parse({ max_tokens: invalid }).maxTokens, undefined);
	}
});

test("provider discovery does not treat the separate Gemini output limit as part of its input limit", () => {
	const row = parse({ inputTokenLimit: 8192, outputTokenLimit: 16384 }, "google-generative-ai");
	assert.equal(row.contextWindow, 8192);
	assert.equal(row.maxTokens, 16384);
	assert.equal(parse({ context_window: 8192, output_token_limit: 99999 }).maxTokens, undefined);
});
