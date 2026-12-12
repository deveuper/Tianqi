import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { patchBackgroundPeers } from "./patchBackgroundPeers.mjs";

test("standalone runner uses the manifest for chord without hiding a missing dependency", async (t) => {
	const temp = await mkdtemp(join(tmpdir(), "pi-runner-peers-"));
	t.after(() => rm(temp, { recursive: true, force: true }));
	const source = await readFile(new URL("./upstream-originals/runner-aliases.js", import.meta.url), "utf8");
	assert.throws(() => patchBackgroundPeers(source + " "), /Unrecognized/);
	const script = join(temp, "aliases.mjs");
	await writeFile(script, patchBackgroundPeers(source));
	const { resolveHostPeerAliases } = await import(pathToFileURL(script).href);
	const chord = "@earendil-works/chord";
	const missing = () => resolveHostPeerAliases(temp).missing;
	assert.ok(missing().includes(chord));
	const host = { name: "@earendil-works/pi-coding-agent", version: "1.7.0" };
	for (const field of ["dependencies", "optionalDependencies"]) {
		await writeFile(join(temp, "package.json"), JSON.stringify({ ...host, [field]: { [chord]: "1" } }));
		assert.ok(missing().includes(chord));
		assert.ok(missing().includes(chord + "/context"));
	}
	await writeFile(join(temp, "package.json"), JSON.stringify(host));
	assert.equal(missing().some(name => name.startsWith(chord)), false);
	assert.ok(missing().includes("@earendil-works/pi-ai"));
});
