import assert from "node:assert/strict";
import test from "node:test";
import { moaSearchScopeFailure } from "./moaSearchScope.mjs";

test("MoA blocks only unfiltered recursive ancestor searches, with Windows/Unix and quoted paths", async () => {
	const directory = async () => true;
	for (const [cwd, parent] of [["D:/SampleDesktop/data/desktop-codex/chat-workspace", "D:/SampleDesktop"], ["/opt/pi/workspace", "/opt/pi"], ["D:/Sample Desktop/workspace", '"D:/Sample Desktop"']]) {
		assert.match(await moaSearchScopeFailure("grep", { path: parent, limit: 50 }, cwd, directory), /未执行/);
		assert.match(await moaSearchScopeFailure("find", { path: parent, pattern: "**/*" }, cwd, directory), /未执行/);
		assert.equal(await moaSearchScopeFailure("grep", { path: parent, glob: "*.ts" }, cwd, directory), undefined);
		assert.equal(await moaSearchScopeFailure("find", { path: parent, pattern: "**/README.md" }, cwd, directory), undefined);
		assert.equal(await moaSearchScopeFailure("grep", { path: "." }, cwd, directory), undefined);
	}
	assert.equal(await moaSearchScopeFailure("grep", { path: "D:/SampleDesktop/projects/example" }, "D:/SampleDesktop/data/chat", directory), undefined);
	assert.equal(await moaSearchScopeFailure("grep", { path: "D:/SampleDesktop" }, "D:/SampleDesktop/data/chat", async () => false), undefined);
	assert.equal(await moaSearchScopeFailure("bash", { command: "rg --files ." }, "D:/SampleDesktop", directory), undefined);
});
