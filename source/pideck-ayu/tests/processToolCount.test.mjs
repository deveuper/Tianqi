import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { buildProcessSummary, isEmptySummary } = loadTsCommonJs("src/renderer/src/components/session/timeline/segmentSummary.ts");

function calls(size, start = 0) {
	const messages = Array.from({ length: size }, (_, i) => ({ id: String(start + i), role: "toolResult", toolName: "read" }));
	return { kind: "process-entry", entry: { kind: "tool-entry", group: { kind: "tool-group", messages } } };
}

test("the folded summary counts all 240 tool rows across 27 batches and excludes empty interim answers", () => {
	const items = [];
	for (let i = 0; i < 27; i++) {
		items.push({ kind: "interim-answer", message: { text: "Checking" } });
		items.push(calls(i < 3 ? 16 : 8, i < 3 ? i * 16 : 48 + (i - 3) * 8));
	}
	items.push({ kind: "interim-answer", message: { text: "  " } });
	assert.deepEqual({ ...buildProcessSummary(items) }, { toolCount: 240, thinkingCount: 0, interimCount: 27, retryCount: 0, errorCount: 0 });
});

test("a tool group's display boundaries never change the count or the other event counters", () => {
	const rest = ["thinking-entry", "retry-entry", "error-entry"].map((kind) => ({ kind: "process-entry", entry: { kind } }));
	assert.equal(isEmptySummary(buildProcessSummary([calls(0)])), true);
	const single = buildProcessSummary([...rest, calls(3)]);
	assert.deepEqual({ ...single }, { toolCount: 3, thinkingCount: 1, interimCount: 0, retryCount: 1, errorCount: 1 });
	assert.deepEqual(buildProcessSummary([calls(1), ...rest, calls(2, 1)]), single);
});
