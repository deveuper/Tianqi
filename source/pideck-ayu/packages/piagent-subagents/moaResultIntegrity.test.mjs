import test from "node:test";
import assert from "node:assert/strict";
import { moaTerminalIntegrity } from "./moaResultIntegrity.mjs";

test("MoA terminal quality failure keeps every original output byte, usage and provider stop evidence", () => {
	for (const message of [{ role: "assistant", content: [{ type: "text", text: "original partial".repeat(2000) + "ORIGINAL_TAIL" }], stopReason: "length", rawStopReason: "length", usage: { input: 10, output: 20, cacheRead: 30 } }, { role: "assistant", content: [{ type: "text", text: "<tool_call><function=read></function></tool_call>" }], stopReason: "stop", usage: { input: 10 } }]) {
		const checked = moaTerminalIntegrity(message);
		assert.equal(checked.stopReason, "error"); assert.equal(checked.moaOriginalStopReason, message.stopReason);
		assert.strictEqual(checked.content, message.content); assert.strictEqual(checked.usage, message.usage);
		assert.equal(message.stopReason, checked.moaOriginalStopReason); assert.equal(checked.rawStopReason, message.rawStopReason);
	}
	for (const message of [{ role: "user", stopReason: "length" }, { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "read" }] }, { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "Explain this <tool_call>example</tool_call> in documentation" }] }]) assert.equal(moaTerminalIntegrity(message), undefined);
});
