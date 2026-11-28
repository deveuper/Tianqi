// Pi-only local distribution; the upstream package remains buildable independently.
const { build } = require("./package.json");
const fs = require("node:fs");
const path = require("node:path");
const { editExecutableTransactionally } = require("./scripts/edit-executable-transactionally.cjs");
const piAgentRoot = path.resolve(__dirname, "../..");
if (process.platform === "win32") {
	const preferredTemp = path.join(piAgentRoot, "temp", "build");
	const preferredCache = path.join(piAgentRoot, "cache", "electron-builder");
	fs.mkdirSync(preferredTemp, { recursive: true });
	if (path.parse(process.env.TEMP || "").root.toLowerCase() !== path.parse(piAgentRoot).root.toLowerCase()) process.env.TEMP = preferredTemp;
	if (path.parse(process.env.TMP || "").root.toLowerCase() !== path.parse(piAgentRoot).root.toLowerCase()) process.env.TMP = process.env.TEMP;
	fs.mkdirSync(preferredCache, { recursive: true });
	if (path.parse(process.env.ELECTRON_BUILDER_CACHE || "").root.toLowerCase() !== path.parse(piAgentRoot).root.toLowerCase()) process.env.ELECTRON_BUILDER_CACHE = preferredCache;
}
module.exports = {
	...build,
	appId: "local.piagent.desktop.codex",
	productName: "Pi DeveAgent",
	executableName: "Pi DeveAgent",
	directories: { ...build.directories, output: path.join(process.env.PIAGENT_HOME || path.resolve(__dirname, "../.."), "app-codex") },
	npmRebuild: false,
	toolsets: { winCodeSign: "1.1.0" },
	// The native builder's legacy editor unpacks macOS symlinks on Windows.
	// Use its checksum-verified Windows-only editor without requiring elevation.
	win: { ...build.win, target: ["dir"], icon: "build/deveagent.ico", signAndEditExecutable: false },
	afterPack: async (context) => {
		await require(build.afterPack).default(context);
		const { x64 } = await require("app-builder-lib/out/toolsets/windows").getRceditBundle("1.1.0");
		const version = context.packager.appInfo.version;
		await editExecutableTransactionally(path.join(context.appOutDir, "Pi DeveAgent.exe"), x64, ["--set-version-string", "ProductName", "Pi DeveAgent", "--set-version-string", "FileDescription", "Pi DeveAgent Desktop", "--set-version-string", "OriginalFilename", "Pi DeveAgent.exe", "--set-file-version", version, "--set-product-version", version, "--set-icon", path.join(__dirname, "build/deveagent.ico"), "--set-requested-execution-level", "asInvoker"]);
	},
	publish: null,
	extraMetadata: { ...build.extraMetadata, version: "1.0.31", productName: "Pi DeveAgent", description: "天启 Tianqi — local Pi workbench" },
	extraResources: [
		{ from: "resources/desktop-mcp-stdio.mjs", to: "desktop-mcp-stdio.mjs" },
		...build.extraResources.filter((entry) => entry.to !== "dsh-runtime"),
		{ from: "resources/optional-extensions", to: "optional-extensions" },
		{ from: "LICENSE", to: "licenses/PiDeck-LICENSE" },
		{ from: "resources/provider-icons-LICENSE.txt", to: "licenses/provider-icons-LICENSE.txt" },
		{ from: "LOCAL-EDITION.md", to: "LOCAL-EDITION.md" },
	],
};

