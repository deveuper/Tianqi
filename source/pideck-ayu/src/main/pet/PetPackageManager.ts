import { app } from "electron";
import { join } from "node:path";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { PetManifest } from "../../shared/types";
import { mainProcessT, normalizeMainProcessLocale, type MainProcessTranslationKey } from "../../shared/i18n/mainProcessCopy";
import { hasAnyBuiltinPetSprite, PetPackageScanner, type BuiltinPetEntry } from "./petPackageScanner.ts";
import builtinPetEntries from "./builtinPets.json";
import { parsePetDexCatalog, readPetSpriteFormat, resolvePetDexRoot, validatePetDexManifest, type PetDexCatalogRecord } from "./petDexCatalog.ts";
import { getLocalHome, isManagedDistribution } from "../localProfile";

/** 内置宠物清单，spritePath 为运行时路径，构建时通过 extraResources 分发出 asar */
type BuiltinPetDefinition = Pick<BuiltinPetEntry, "id" | "displayName" | "description"> & { dir: string; file: string };
const BUILTIN_PETS = builtinPetEntries as BuiltinPetDefinition[];

/**
 * 宠物 sprite 资源路径：开发模式从项目 build/pets 目录读取（与 extraResources 的 from 一致），
 * 打包后从 process.resourcesPath/pets（extraResources 的 to）读取，避免解码大图时载入 app.asar。
 */
function petResourcesDir(): string {
	if (app.isPackaged) return join(process.resourcesPath, "pets");
	const appPathPets = join(app.getAppPath(), "build", "pets");
	const hasBuiltinSprites = hasAnyBuiltinPetSprite(BUILTIN_PETS.map((pet) => join(appPathPets, pet.dir, pet.file)));
	return hasBuiltinSprites ? appPathPets : join(__dirname, "../../build/pets");
}

/**
 * PetPackageManager —— 内置 + petdex 双轨宠物包管理。
 * 扫描/缓存逻辑在 PetPackageScanner（无 electron 依赖）：spritesheet 指纹未变时
 * 复用缓存；manifest 只带 pideck-pet:// 协议 URL（图片由协议 handler 按需读文件），
 * 不再经 IPC 搬运 base64 大字符串。
 */
export class PetPackageManager {
	private readonly resourcesRoot = petResourcesDir();
	private readonly petdexRoot = resolvePetDexRoot(isManagedDistribution(), getLocalHome(), app.getPath("home"));
	private catalog: Promise<PetDexCatalogRecord[]> | null = null;

	private readonly builtin: BuiltinPetEntry[] = BUILTIN_PETS.map((p) => ({
		id: p.id,
		displayName: p.displayName,
		description: p.description,
		spritePath: join(this.resourcesRoot, p.dir, p.file),
	}));

	private readonly scanner = new PetPackageScanner(this.builtin, this.petdexRoot);

	constructor(private readonly getLanguage: () => unknown = () => "zh-CN") {}

	list(): Promise<PetManifest[]> {
		return this.scanner.list();
	}

	async searchCatalog(query: string) {
		const normalized = query.trim().toLocaleLowerCase();
		const [catalog, installed] = await Promise.all([this.loadCatalog(), this.list()]);
		const installedIds = new Set(installed.map((pet) => pet.id));
		return catalog
			.filter((pet) => !normalized || `${pet.slug} ${pet.displayName} ${pet.kind} ${pet.submittedBy}`.toLocaleLowerCase().includes(normalized))
			.slice(0, 30)
			.map(({ slug, displayName, kind, submittedBy }) => ({ slug, displayName, kind, submittedBy, installed: installedIds.has(slug) }));
	}

	async installCatalogItem(slug: string): Promise<void> {
		if (!/^[a-z0-9][a-z0-9-]{0,63}$/i.test(slug)) throw new Error("Invalid PetDex pet id");
		const pet = (await this.loadCatalog()).find((item) => item.slug === slug);
		if (!pet) throw new Error("PetDex pet was not found in the official catalog");
		const target = join(this.petdexRoot, pet.slug);
		if (await this.get(pet.slug)) return;
		await mkdir(this.petdexRoot, { recursive: true });
		const stage = join(this.petdexRoot, `.install-${pet.slug}-${randomUUID()}`);
		await mkdir(stage, { recursive: false });
		try {
			const [metadataBytes, spriteBytes] = await Promise.all([this.fetchPetDexBytes(pet.petJsonUrl, 256 * 1024), this.fetchPetDexBytes(pet.spritesheetUrl, 12 * 1024 * 1024)]);
			const rawManifest: unknown = JSON.parse(new TextDecoder().decode(metadataBytes));
			const format = readPetSpriteFormat(spriteBytes);
			if (!format) throw new Error("PetDex sprite is not a PNG or WebP image");
			const sharp = (await import("sharp")).default;
			const dimensions = await sharp(spriteBytes).metadata();
			if (dimensions.width !== 1536 || (dimensions.height !== 1872 && dimensions.height !== 2288)) {
				throw new Error("This PiAgent build supports PetDex sprite sheets sized 1536×1872 or 1536×2288");
			}
			const spriteName = `spritesheet.${format}`;
			const manifest = validatePetDexManifest(rawManifest, pet.slug, spriteName);
			if (pet.submittedBy) manifest.description = [manifest.description, `PetDex creator: ${pet.submittedBy}`].filter(Boolean).join(" · ");
			await writeFile(join(stage, spriteName), spriteBytes, { flag: "wx" });
			await writeFile(join(stage, "pet.json"), `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx" });
			await rename(stage, target);
		} catch (error) {
			await rm(stage, { recursive: true, force: true });
			throw error;
		}
	}

	async get(id: string): Promise<PetManifest | null> {
		return (await this.scanner.list()).find((m) => m.id === id) ?? null;
	}

	/** petId → 雪碧图磁盘路径（pideck-pet:// 协议 handler 用）。 */
	resolveSpritePath(petId: string): Promise<string | null> {
		return this.scanner.resolveSpritePath(petId);
	}

	/** 协议允许读取的根目录（内置资源目录 + petdex 根）。 */
	spriteRoots(): string[] {
		return [this.resourcesRoot, this.petdexRoot];
	}

	private loadCatalog(): Promise<PetDexCatalogRecord[]> {
		if (!this.catalog) {
			this.catalog = this.fetchPetDexBytes("https://petdex.dev/api/manifest", 8 * 1024 * 1024)
				.then((bytes) => parsePetDexCatalog(JSON.parse(new TextDecoder().decode(bytes))))
				.catch((error) => {
					this.catalog = null;
					throw error;
				});
		}
		return this.catalog;
	}

	private async fetchPetDexBytes(rawUrl: string, maxBytes: number): Promise<Uint8Array> {
		const copy = (key: MainProcessTranslationKey, params?: Record<string, string | number>) => mainProcessT(normalizeMainProcessLocale(this.getLanguage()), key, params);
		const trustedUrl = (value: string, base?: URL): URL => {
			let candidate: URL;
			try {
				candidate = new URL(value, base);
			} catch {
				throw new Error(copy("pet.downloadUntrusted"));
			}
			if (candidate.protocol !== "https:" || (candidate.hostname !== "petdex.dev" && candidate.hostname !== "assets.petdex.dev") || candidate.username || candidate.password || candidate.port) {
				throw new Error(copy("pet.downloadUntrusted"));
			}
			return candidate;
		};
		let url = trustedUrl(rawUrl);
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(), 20_000);
		try {
			for (let redirects = 0; ; redirects++) {
				let response: Response;
				try {
					response = await fetch(url, { signal: controller.signal, redirect: "manual" });
				} catch {
					throw new Error(copy(controller.signal.aborted ? "pet.downloadTimeout" : "pet.downloadNetworkFailed"));
				}
				if ([301, 302, 303, 307, 308].includes(response.status)) {
					await response.body?.cancel();
					if (redirects >= 5) throw new Error(copy("pet.downloadRedirectLimit"));
					const location = response.headers.get("location");
					if (!location?.trim()) throw new Error(copy("pet.downloadRedirectInvalid"));
					// Check each hop before requesting it; fetch must never follow redirects itself.
					url = trustedUrl(location, url);
					continue;
				}
				if (!response.ok || !response.body) {
					await response.body?.cancel();
					throw new Error(copy("pet.downloadFailed", { status: response.status }));
				}
				try {
					if (response.url) trustedUrl(response.url);
				} catch (error) {
					await response.body.cancel();
					throw error;
				}
				const announcedLength = Number(response.headers.get("content-length"));
				if (Number.isFinite(announcedLength) && announcedLength > maxBytes) {
					await response.body.cancel();
					throw new Error(copy("pet.downloadTooLarge"));
				}
				const reader = response.body.getReader();
				const chunks: Uint8Array[] = [];
				let size = 0;
				for (;;) {
					let chunk: ReadableStreamReadResult<Uint8Array>;
					try {
						chunk = await reader.read();
					} catch {
						throw new Error(copy(controller.signal.aborted ? "pet.downloadTimeout" : "pet.downloadNetworkFailed"));
					}
					const { done, value } = chunk;
					if (done) break;
					size += value.byteLength;
					if (size > maxBytes) {
						await reader.cancel();
						throw new Error(copy("pet.downloadTooLarge"));
					}
					chunks.push(value);
				}
				const result = new Uint8Array(size);
				let offset = 0;
				for (const chunk of chunks) {
					result.set(chunk, offset);
					offset += chunk.byteLength;
				}
				return result;
			}
		} catch (error) {
			if (controller.signal.aborted) throw new Error(copy("pet.downloadTimeout"));
			throw error;
		} finally {
			clearTimeout(timeout);
		}
	}
}
