import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { rm, open, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { createInflateRaw } from "node:zlib";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { LocalRuntimeRelease } from "../../shared/types/localModels";
import { record } from "./localModelValidation";

const API = "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8";
const MAX_ZIP = 1024 * 1024 * 1024;
const MAX_EXTRACTED = 5 * 1024 * 1024 * 1024;
const ASSET_NAME = /^llama-[A-Za-z0-9._-]+-bin-win-(?:cpu|cuda-[A-Za-z0-9._-]+)-x64\.zip$/;
export function officialAsset(url: string): boolean {
	try { const parsed = new URL(url); return parsed.protocol === "https:" && parsed.hostname === "github.com" && parsed.pathname.startsWith("/ggml-org/llama.cpp/releases/download/") && !parsed.username && !parsed.password; } catch { return false; }
}
export function parseReleases(raw: unknown): LocalRuntimeRelease[] {
	if (!Array.isArray(raw)) throw new Error("官方发行清单无效");
	return raw.filter(record).filter((item) => !item.prerelease && !item.draft && typeof item.tag_name === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(item.tag_name)).map((item) => ({
		tag: String(item.tag_name), name: String(item.name ?? item.tag_name),
		assets: (Array.isArray(item.assets) ? item.assets : []).filter(record).filter((asset) => typeof asset.name === "string" && ASSET_NAME.test(asset.name) && typeof asset.browser_download_url === "string" && officialAsset(asset.browser_download_url) && typeof asset.size === "number" && asset.size > 0 && asset.size <= MAX_ZIP).map((asset) => ({ name: String(asset.name), url: String(asset.browser_download_url), size: Number(asset.size), variant: String(asset.name).includes("-cuda-") ? "cuda" as const : "cpu" as const, sha256: typeof asset.digest === "string" && /^sha256:[a-f0-9]{64}$/.test(asset.digest) ? asset.digest.slice(7) : undefined })),
	})).filter((release) => release.assets.length > 0);
}

export function parseOfficialReleaseFeed(xml: string): string[] {
	return [...new Set([...xml.matchAll(/<link\b[^>]*\bhref="https:\/\/github\.com\/ggml-org\/llama\.cpp\/releases\/tag\/([A-Za-z0-9._-]{1,100})"[^>]*\/>/g)].map((match) => match[1]))].slice(0, 4);
}
export function parseOfficialAssetHtml(html: string, tag: string): Omit<LocalRuntimeRelease["assets"][number], "size">[] {
	if (!/^[A-Za-z0-9._-]{1,100}$/.test(tag)) throw new Error("发行标签无效");
	const assets: Omit<LocalRuntimeRelease["assets"][number], "size">[] = [];
	for (const row of html.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/g)) {
		const href = row[1].match(/<a\b[^>]*\bhref="([^"<>]+)"/)?.[1]; const digest = row[1].match(/sha256:([a-f0-9]{64})\b/)?.[1];
		if (!href || !digest) continue;
		const url = new URL(href, "https://github.com"); const prefix = `/ggml-org/llama.cpp/releases/download/${tag}/`; const name = url.pathname.slice(prefix.length);
		if (!url.pathname.startsWith(prefix) || !ASSET_NAME.test(name) || !officialAsset(url.toString()) || url.search || url.hash || assets.some((asset) => asset.name === name)) continue;
		assets.push({ name, url: url.toString(), sha256: digest, variant: name.includes("-cuda-") ? "cuda" : "cpu" });
	}
	return assets.slice(0, 8);
}
async function boundedText(response: Response, limit: number): Promise<string> {
	if (!response.body) throw new Error("GitHub 未返回内容"); let bytes = 0; const chunks: Buffer[] = [];
	for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) { bytes += chunk.byteLength; if (bytes > limit) throw new Error("GitHub 清单内容超限"); chunks.push(Buffer.from(chunk)); }
	return Buffer.concat(chunks).toString("utf8");
}

const CRC_TABLE = Array.from({ length: 256 }, (_, byte) => { let crc = byte; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); return crc >>> 0; });
/** Production path: ZIP metadata only is buffered; entry bytes stream from disk to disk. */
export async function extractRuntimeZipFile(archive: string, destination: string, signal: AbortSignal): Promise<string> {
	const handle = await open(archive, "r");
	const entries: { name: string; packed: number; size: number; method: number; crc: number; start: number }[] = [];
	try {
		const info = await handle.stat(); if (info.size > MAX_ZIP || info.size < 22) throw new Error("ZIP 大小无效");
		const read = async (offset: number, size: number) => { if (signal.aborted) throw new Error("解压已取消"); const buffer = Buffer.alloc(size); const result = await handle.read(buffer, 0, size, offset); if (result.bytesRead !== size) throw new Error("ZIP 数据截断"); return buffer; };
		const tail = await read(Math.max(0, info.size - 65557), Math.min(info.size, 65557)); let end = -1;
		for (let i = tail.length - 22; i >= 0; i--) if (tail.readUInt32LE(i) === 0x06054b50) { end = i; break; }
		if (end < 0 || tail.readUInt16LE(end + 4) || tail.readUInt16LE(end + 6)) throw new Error("ZIP 目录无效");
		const count = tail.readUInt16LE(end + 10); const offset = tail.readUInt32LE(end + 16); const size = tail.readUInt32LE(end + 12);
		if (!count || count > 4096 || size > 4 * 1024 * 1024 || offset + size > info.size - tail.length + end) throw new Error("ZIP 目录超限");
		const central = await read(offset, size); let cursor = 0; let total = 0; const names = new Set<string>();
		for (let i = 0; i < count; i++) {
			if (cursor + 46 > central.length || central.readUInt32LE(cursor) !== 0x02014b50) throw new Error("ZIP 目录损坏");
			const flags = central.readUInt16LE(cursor + 8); const method = central.readUInt16LE(cursor + 10); const crc = central.readUInt32LE(cursor + 16);
			const packed = central.readUInt32LE(cursor + 20); const unpacked = central.readUInt32LE(cursor + 24); const n = central.readUInt16LE(cursor + 28); const extra = central.readUInt16LE(cursor + 30); const comment = central.readUInt16LE(cursor + 32); const attrs = central.readUInt32LE(cursor + 38); const localOffset = central.readUInt32LE(cursor + 42);
			if (cursor + 46 + n + extra + comment > central.length) throw new Error("ZIP 文件名损坏");
			const name = central.subarray(cursor + 46, cursor + 46 + n).toString("utf8").replace(/\\/g, "/"); const components = name.replace(/\/$/, "").split("/"); const kind = (attrs >>> 16) & 0xf000;
			if (!name || name.startsWith("/") || components.some((part) => !part || part === "." || part === ".." || /[\x00-\x1f:]/.test(part) || /[. ]$/.test(part) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))) throw new Error("ZIP 包含不安全路径");
			if ((kind !== 0 && kind !== 0x8000 && kind !== 0x4000) || (flags & 1) || ![0, 8].includes(method) || names.has(name.toLowerCase())) throw new Error("ZIP 包含链接、重复路径或不支持的格式"); names.add(name.toLowerCase());
			total += unpacked; if (total > MAX_EXTRACTED || (packed > 0 && unpacked / packed > 1000)) throw new Error("ZIP 解压大小超限");
			const header = await read(localOffset, 30); if (header.readUInt32LE(0) !== 0x04034b50) throw new Error("ZIP 条目损坏");
			const start = localOffset + 30 + header.readUInt16LE(26) + header.readUInt16LE(28); if (start + packed > offset) throw new Error("ZIP 数据越界");
			if (!name.endsWith("/")) entries.push({ name, packed, size: unpacked, method, crc, start });
			cursor += 46 + n + extra + comment;
		}
	} finally { await handle.close(); }
	const servers = entries.filter((entry) => /(?:^|\/)llama-server\.exe$/i.test(entry.name)); if (servers.length !== 1) throw new Error("发行包缺少唯一 llama-server.exe");
	for (const entry of entries) {
		if (signal.aborted) throw new Error("解压已取消"); const target = resolve(destination, entry.name); if (!target.startsWith(resolve(destination) + sep)) throw new Error("ZIP 路径越界");
		await mkdir(dirname(target), { recursive: true }); let bytes = 0; let crc = 0xffffffff;
		const verify = new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; if (bytes > entry.size) { callback(new Error("ZIP 解压大小不匹配")); return; } for (const byte of chunk) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ byte) & 0xff]; callback(null, chunk); } });
		if (entry.packed === 0) await writeFile(target, Buffer.alloc(0), { flag: "wx" });
		else if (entry.method === 8) await pipeline(createReadStream(archive, { start: entry.start, end: entry.start + entry.packed - 1 }), createInflateRaw(), verify, createWriteStream(target, { flags: "wx" }), { signal });
		else await pipeline(createReadStream(archive, { start: entry.start, end: entry.start + entry.packed - 1 }), verify, createWriteStream(target, { flags: "wx" }), { signal });
		if (bytes !== entry.size || ((crc ^ 0xffffffff) >>> 0) !== entry.crc) throw new Error("ZIP 内容校验失败");
	}
	return join(destination, servers[0].name);
}

export class LocalRuntimeInstaller {
	private cachedReleases?: { expires: number; releases: LocalRuntimeRelease[] };
	constructor(readonly root: string, private readonly fetcher: typeof fetch = fetch) {}
	async releases(signal?: AbortSignal): Promise<LocalRuntimeRelease[]> {
		if (this.cachedReleases && this.cachedReleases.expires > Date.now()) return this.cachedReleases.releases;
		let releases: LocalRuntimeRelease[]; let apiError = "";
		try {
			const response = await this.fetcher(API, { signal, headers: { Accept: "application/vnd.github+json", "User-Agent": "Pi-DeveAgent-local-runtime" } });
			if (!response.ok) throw new Error(`GitHub API HTTP ${response.status}`);
			releases = parseReleases(JSON.parse(await boundedText(response, 4 * 1024 * 1024)));
			if (!releases.length) throw new Error("GitHub API 没有提供 Windows 发行包");
		} catch (error) {
			if (signal?.aborted) throw error; apiError = String(error);
			// GitHub anonymous API can be rate limited. Same official repository's Atom
			// and HTML asset listing expose release links and SHA256 without credentials.
			try { releases = await this.releasesFromOfficialHtml(signal); } catch (fallback) { throw new Error(`官方发行查询失败：${apiError}；官方网页回退：${String(fallback)}`); }
		}
		this.cachedReleases = { expires: Date.now() + 60000, releases }; return releases;
	}
	private async releasesFromOfficialHtml(signal?: AbortSignal): Promise<LocalRuntimeRelease[]> {
		const feed = await this.fetcher("https://github.com/ggml-org/llama.cpp/releases.atom", { signal }); if (!feed.ok) throw new Error(`Atom HTTP ${feed.status}`);
		const tags = parseOfficialReleaseFeed(await boundedText(feed, 1024 * 1024));
		for (const tag of tags) {
			const page = await this.fetcher(`https://github.com/ggml-org/llama.cpp/releases/expanded_assets/${tag}`, { signal }); if (!page.ok) continue;
			const candidates = parseOfficialAssetHtml(await boundedText(page, 2 * 1024 * 1024), tag); if (!candidates.length) continue;
			const assets = await Promise.all(candidates.map(async (asset) => {
				const head = await this.fetcher(asset.url, { method: "HEAD", signal }); const size = Number(head.headers.get("content-length"));
				return head.ok && Number.isSafeInteger(size) && size > 0 && size <= MAX_ZIP ? { ...asset, size } : undefined;
			}));
			const verified = assets.filter((asset): asset is LocalRuntimeRelease["assets"][number] => !!asset);
			if (verified.length) return [{ tag, name: tag, assets: verified }];
		}
		throw new Error("官方网页没有提供带 SHA256 与确切大小的 Windows CPU/CUDA 包");
	}
	resolveVersion(key: string): string {
		if (!/^[A-Za-z0-9._-]{1,120}$/.test(key)) throw new Error("运行时版本路径无效");
		const pointer = join(this.root, key, "installation.json");
		const manifest: unknown = JSON.parse(readFileSync(pointer, "utf8"));
		if (!record(manifest) || typeof manifest.executable !== "string" || !/^[A-Za-z0-9_./-]+$/.test(manifest.executable) || manifest.executable.split("/").includes("..")) throw new Error("运行时安装记录无效");
		const executable = resolve(this.root, key, manifest.executable);
		if (!executable.startsWith(resolve(this.root, key) + sep) || !existsSync(executable)) throw new Error("托管运行时文件缺失");
		return executable;
	}
	async install(tag: string, assetName: string, probe: (path: string) => Promise<unknown>, signal: AbortSignal): Promise<string> {
		const release = (await this.releases(signal)).find((item) => item.tag === tag); const asset = release?.assets.find((item) => item.name === assetName);
		if (!asset) throw new Error("请选择官方发行清单中的 Windows CPU/CUDA 包");
		const key = `${tag}-${asset.variant}-${createHash("sha256").update(asset.name).digest("hex").slice(0, 8)}`;
		if (existsSync(join(this.root, key))) { const path = this.resolveVersion(key); await probe(path); return key; }
		const temporary = join(this.root, `.pending-${Date.now()}`); mkdirSync(temporary, { recursive: true });
		try {
			const response = await this.fetcher(asset.url, { signal }); if (!response.ok || !response.body) throw new Error(`下载失败 HTTP ${response.status}`);
			const archive = join(temporary, ".download.zip"); let bytes = 0; const hash = createHash("sha256");
			const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) { bytes += chunk.length; if (bytes > asset.size || bytes > MAX_ZIP) callback(new Error("下载超出发行包大小")); else { hash.update(chunk); callback(null, chunk); } } });
			await pipeline(Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]), limiter, createWriteStream(archive, { flags: "wx" }), { signal });
			if (bytes !== asset.size) throw new Error("下载内容长度不匹配");
			const sha256 = hash.digest("hex"); if (asset.sha256 && sha256 !== asset.sha256) throw new Error("官方 SHA256 校验失败");
			const executable = await extractRuntimeZipFile(archive, temporary, signal); await rm(archive); await probe(executable); if (signal.aborted) throw new Error("安装已取消");
			writeFileSync(join(temporary, "installation.json"), JSON.stringify({ tag, asset: asset.name, executable: executable.slice(temporary.length + 1).replace(/\\/g, "/"), sha256 }));
			renameSync(temporary, join(this.root, key)); return key;
		} finally { await rm(temporary, { force: true, recursive: true }); }
	}
}
