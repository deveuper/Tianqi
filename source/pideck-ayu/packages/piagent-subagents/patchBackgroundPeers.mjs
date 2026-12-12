import { createHash } from "node:crypto";

// Only transform the reviewed 0.72.1 copy in a new distribution. Do not change the active Pi installation.
export function patchBackgroundPeers(source) {
	const text = source.replaceAll("\r\n", "\n");
	if (createHash("sha256").update(text).digest("hex") !== "7d259ec64a8e8189fa54b96105c337656b42b9ed989ab6aeb09edf0835871f1c") {
		throw new Error("Unrecognized pi-subagents runner-aliases.js. Review the host dependency checks before packaging.");
	}
	const start = text.indexOf("    // Only known stable pre-chord");
	const end = text.indexOf("    for (const { specifier, pkg, subpath } of required)", start);
	if (start < 0 || end <= start) throw new Error("Missing runner peer selection");
	// Pi dropped chord in 1.2. Check the actual host manifest, including optional dependencies.
	return text.slice(0, start) + [
		'    const needsChord = hostManifest?.name !== "@earendil-works/pi-coding-agent" ||',
		'        [hostManifest.dependencies, hostManifest.optionalDependencies].some(deps => Object.hasOwn(deps ?? {}, "@earendil-works/chord"));',
		'    const required = needsChord ? [...HOST_PEER_ALIASES, ...CHORD_PEER_ALIASES] : HOST_PEER_ALIASES;',
		"",
	].join("\n") + text.slice(end);
}
