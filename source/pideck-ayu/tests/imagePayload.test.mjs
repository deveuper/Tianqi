import assert from "node:assert/strict";
import test from "node:test";
import { loadTsCommonJs } from "./helpers/loadTsCommonJs.mjs";

const { imageContentSrc, loadImageBase64, hydrateImageContents, hasImageSource } = loadTsCommonJs("src/shared/imageContentSrc.ts");
const image = { type: "image", data: "data:image/jpeg;base64,QUJD", mimeType: "image/png" };
const noRead = async () => { throw new Error("unexpected read"); };

test("an inline data URL keeps its actual MIME and a single header on display and replay", async () => {
	assert.equal(imageContentSrc(image), image.data);
	const replay = await hydrateImageContents([image], noRead);
	assert.equal(replay.length, 1);
	assert.equal(replay[0].data, "QUJD");
	assert.equal(replay[0].mimeType, "image/jpeg");
	assert.equal(imageContentSrc(replay[0]), image.data);
	assert.equal(image.data, "data:image/jpeg;base64,QUJD");
});

test("raw bytes with missing MIME, IPC payloads and ref-only lazy loads", async () => {
	assert.equal(imageContentSrc({ data: "QUJD", mimeType: "" }), "data:image/png;base64,QUJD");
	const ref = { ref: "sample.webp", mimeType: "image/png" };
	assert.equal(imageContentSrc(ref), "pideck-img://blob/sample.webp");
	const payload = await loadImageBase64(ref, async () => ({ data: "DATA:IMAGE/WEBP;charset=utf-8;BASE64,QUJD", mimeType: "image/png" }));
	assert.equal(payload.data, "QUJD");
	assert.equal(payload.mimeType, "image/webp");
	assert.equal(await loadImageBase64(ref, noRead), null);
});

test("malformed, nested, non-image and empty data URLs are not forwarded", async () => {
	for (const data of ["data:image/png;base64,", "data:text/html;base64,QUJD", "data:image/png,abc", "data:image/png;base64,data:image/png;base64,QUJD", "data:image/png;base64"]) {
		const value = { ...image, data };
		assert.equal(hasImageSource(value), false);
		assert.equal(imageContentSrc(value), null);
		assert.equal(await loadImageBase64(value, noRead), null);
		assert.equal(imageContentSrc({ ...value, ref: "fallback.png" }), "pideck-img://blob/fallback.png");
	}
});
