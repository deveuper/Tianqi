import { join } from "node:path";

const PETDEX_ASSET_HOST = "assets.petdex.dev";

export type PetDexCatalogRecord = {
	slug: string;
	displayName: string;
	kind: string;
	submittedBy: string;
	spritesheetUrl: string;
	petJsonUrl: string;
};

export type PetDexCatalogItem = Pick<PetDexCatalogRecord, "slug" | "displayName" | "kind" | "submittedBy"> & { installed: boolean };

export function resolvePetDexRoot(managed: boolean, localHome: string, userHome: string): string {
	return managed ? join(localHome, "data", "pets") : join(userHome, ".codex", "pets");
}

export function parsePetDexCatalog(value: unknown): PetDexCatalogRecord[] {
	if (!value || typeof value !== "object" || !("pets" in value) || !Array.isArray(value.pets)) throw new Error("PetDex catalog response is invalid");
	const records: PetDexCatalogRecord[] = [];
	for (const row of value.pets) {
		if (!row || typeof row !== "object") continue;
		const item = row as Record<string, unknown>;
		if (typeof item.slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/i.test(item.slug)) continue;
		if (typeof item.displayName !== "string" || !item.displayName.trim()) continue;
		if (typeof item.spritesheetUrl !== "string" || typeof item.petJsonUrl !== "string") continue;
		if (!isPetDexAssetUrl(item.spritesheetUrl) || !isPetDexAssetUrl(item.petJsonUrl)) continue;
		records.push({
			slug: item.slug,
			displayName: item.displayName.trim().slice(0, 100),
			kind: typeof item.kind === "string" ? item.kind.slice(0, 40) : "pet",
			submittedBy: typeof item.submittedBy === "string" ? item.submittedBy.slice(0, 80) : "PetDex creator",
			spritesheetUrl: item.spritesheetUrl,
			petJsonUrl: item.petJsonUrl,
		});
	}
	return records;
}

export function isPetDexAssetUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return url.protocol === "https:" && url.hostname === PETDEX_ASSET_HOST && !url.username && !url.password && !url.port;
	} catch {
		return false;
	}
}

export function readPetSpriteFormat(bytes: Uint8Array): "png" | "webp" | null {
	if (bytes.length < 16) return null;
	if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return "png";
	if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "webp";
	return null;
}

export function validatePetDexManifest(value: unknown, slug: string, spritePath: string): { id: string; displayName: string; description: string; spritesheetPath: string } {
	if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(slug) || !value || typeof value !== "object") throw new Error("PetDex package metadata is invalid");
	const item = value as Record<string, unknown>;
	const displayName = typeof item.displayName === "string" && item.displayName.trim() ? item.displayName.trim().slice(0, 100) : slug;
	const description = typeof item.description === "string" ? item.description.trim().slice(0, 1000) : "";
	return { id: slug, displayName, description, spritesheetPath: spritePath };
}
