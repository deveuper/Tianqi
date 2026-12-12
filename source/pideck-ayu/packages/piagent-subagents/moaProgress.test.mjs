import assert from "node:assert/strict";
import test from "node:test";
import { moaStepProgress } from "./moaProgress.mjs";

test("real child progress retains workflow index, native child identity, actual tool activity and bounded preview", () => {
	const roles = [{ agent: "proposal-a", name: "研究", model: "provider/model", kind: "proposal" }];
	const progress = moaStepProgress({ agent: "proposal-a", label: "第2轮 · 研究", status: "running", runId: "native-child", turnCount: 2, toolCount: 1, currentTool: "grep", currentPath: "D:/SampleDesktop/project", currentToolStartedAt: 40, lastActivityAt: 50, recentOutput: ["x".repeat(1600)] }, 3, "parent-workflow", roles);
	assert.equal(progress.childId, "parent-workflow:3"); assert.equal(progress.childRunId, "native-child");
	assert.equal(progress.round, 2); assert.equal(progress.currentTool, "grep"); assert.equal(progress.toolCount, 1);
	assert.equal(progress.at, 50); assert.equal(progress.text.length, 1000); assert.equal(progress.phase, "discussion");
	assert.equal(moaStepProgress({ agent: "foreign-child" }, 0, "parent", roles), undefined);
});
