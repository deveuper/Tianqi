import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { isManagedDistribution, resolveManagedPiRuntime } from "../localProfile";
import type { ModelCapabilityCandidate } from "./modelCapabilityMatch";
import { generatePiAiCatalogFromFiles } from "./piAiCatalogGenerate";
import { parsePiAiCatalogArtifact } from "./piAiBuiltinCatalog";

let cached: { packageRoot: string; version: string; at: number; entries: readonly ModelCapabilityCandidate[] } | undefined;

/** Read official package metadata, never instantiate its SDK or use its credentials. */
export function readInstalledPiModelCatalog(packageRoot: string): readonly ModelCapabilityCandidate[] {
	try {
		const metadata = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8"));
		if (metadata.name !== "@earendil-works/pi-coding-agent") return [];
		const requireFromPi = createRequire(join(packageRoot, "package.json"));
		// Pi AI is ESM-only: require.resolve(root) may reject its import-only export.
		// Resolve the package directory from Pi's own Node module search roots instead.
		const aiDir = requireFromPi.resolve
			.paths("@earendil-works/pi-ai")
			?.map((root) => join(root, "@earendil-works", "pi-ai"))
			.find((root) => existsSync(join(root, "package.json")));
		if (!aiDir) return [];
		const aiMetadata = JSON.parse(readFileSync(join(aiDir, "package.json"), "utf8"));
		if (aiMetadata.name !== "@earendil-works/pi-ai" || typeof aiMetadata.version !== "string") return [];
		if (cached?.packageRoot === packageRoot && cached.version === aiMetadata.version && Date.now() - cached.at < 60 * 1000) return cached.entries;
		const dir = join(aiDir, "dist", "providers", "data");
		let totalBytes = 0;
		const files = readdirSync(dir)
			.filter((name) => /^[a-z0-9_-]+\.json$/i.test(name))
			.sort()
			.map((name) => {
				const path = join(dir, name),
					size = statSync(path).size;
				totalBytes += size;
				if (size > 2 * 1024 * 1024 || totalBytes > 16 * 1024 * 1024) throw new Error("Installed catalog too large");
				return { name, content: readFileSync(path, "utf8") };
			});
		const generated = generatePiAiCatalogFromFiles(files, aiMetadata.version);
		const entries = parsePiAiCatalogArtifact(generated.catalogText, generated.manifestText).flatMap((entry): ModelCapabilityCandidate[] =>
			entry.provider ? [{ ...entry, provider: entry.provider, source: "pi-installed", input: entry.input?.filter((value): value is "text" | "image" => value === "text" || value === "image") }] : [],
		);
		cached = { packageRoot, version: aiMetadata.version, at: Date.now(), entries };
		return entries;
	} catch {
		return [];
	}
}

/** Managed shells follow the selected official slot after an independent Pi update. */
export function getInstalledPiModelCatalog(): readonly ModelCapabilityCandidate[] {
	if (!isManagedDistribution()) return [];
	try {
		return readInstalledPiModelCatalog(resolveManagedPiRuntime().packageRoot);
	} catch {
		return [];
	}
}
