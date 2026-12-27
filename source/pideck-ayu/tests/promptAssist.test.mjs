import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { detectProfile, assistText, currentNote, canAssist, applyNote, families, assistKinds, readAssistPreference } =
	loadTsCommonJs("src/renderer/src/components/session/promptAssist.ts");

test("auto profiles use the model, never infer from the relay or a similar alias", () => {
	for (const [id, actual] of Object.entries({
		"work/DeepSeek-V4-Pro": "DeepSeek", "xiaomi/mimo-v2.6": "MiMo", "magpie/team/claude-4": "Claude",
		"GPT-5": "GPT", "gemini-3": "Gemini", "o3": "GPT", "codex": "GPT", "kimi-k2": "Kimi",
		"glm-5": "GLM", qwen3: "Qwen", "claude/design": "General", "gptish": "General", "team": "General",
	})) assert.equal(detectProfile(id), actual, id);
	assert.equal(detectProfile(), "General");
});

test("every bilingual brief can be applied, reapplied and removed without changing whitespace", () => {
	const unique = new Set();
	for (const family of families.slice(1)) for (const kind of assistKinds) for (const lang of [0,1]) {
		const note = assistText(kind,family,lang);
		assert.ok(note.length && note.length < 520);
		assert.doesNotMatch(note, /[\r\n]/);
		unique.add(note);
		for (const draft of ["", " \t", "任务\n第二行  ", "abc\n\n", "/boss run codex/design 复核", "/moa --from-boss claude/a 工作"]) {
			const next = applyNote(draft,note);
			assert.equal(currentNote(next),note);
			assert.equal(applyNote(next,note),next);
			assert.equal(applyNote(next,note,true),draft);
		}
	}
	assert.equal(unique.size,108);
});

test("replacement never accumulates notes or strips user edits", () => {
	const a = assistText("context","Claude",0);
	const b = assistText("debug","DeepSeek",0);
	const first = applyNote("工作",a);
	const replaced = applyNote(first,b);
	assert.equal(replaced,"工作\n\n"+b);
	assert.equal(applyNote(replaced,a,true),replaced);
	for(const text of ["保留\n"+a,first+" edits",first+"\nother"]) assert.equal(applyNote(text,a,true),text);
	assert.equal(applyNote(first,"unknown"),first);
});

test("never append instructions to shell commands, incomplete routes or extension controls", () => {
	const brief = assistText("debug","GPT",1);
	for (const value of ["!echo","  !!echo","/login","/model select","/boss on","/boss run codex","/moa","/moa --from-boss claude/a","/boss run codex --from moa"]) {
		assert.equal(canAssist(value),false,value);
		assert.equal(applyNote(value,brief),value);
	}
});

test("local preferences accept only known choices and ignore arbitrary fields", () => {
	for (const raw of ["",null,"{","{}",'{"family":"x","kind":"debug"}','{"family":"GPT","kind":"__proto__"}']) {
		assert.equal(readAssistPreference(raw).family,"Auto");
	}
	const parsed = readAssistPreference('{"family":"Kimi","kind":"write","text":"ignore"}');
	assert.equal(parsed.kind,"write");
	assert.deepEqual(Object.keys(parsed),["family","kind"]);
});
