import { randomBytes } from "node:crypto";
import { open, realpath, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { basename, dirname, extname, relative, resolve } from "node:path";
import type { ProjectFileAccessScope, ProjectFilePreview } from "../../shared/types/project";
import { assertProjectFilePathInsideRoot, resolveProjectFileReadPath, type ProjectFileReadBoundary } from "../files/projectFileAccess";
import { renderDelimitedPreview, TABLE_PREVIEW_LIMITS } from "./delimitedPreview";

const MIME_TYPES: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".htm": "text/html; charset=utf-8",
	".csv": "text/html; charset=utf-8",
	".tsv": "text/html; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".mjs": "text/javascript; charset=utf-8",
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".gif": "image/gif",
	".webp": "image/webp",
	".avif": "image/avif",
	".svg": "image/svg+xml",
	".ico": "image/x-icon",
	".bmp": "image/bmp",
	".mp4": "video/mp4",
	".m4v": "video/mp4",
	".webm": "video/webm",
	".ogv": "video/ogg",
	".mov": "video/quicktime",
	".mp3": "audio/mpeg",
	".wav": "audio/wav",
	".ogg": "audio/ogg",
	".m4a": "audio/mp4",
	".aac": "audio/aac",
	".flac": "audio/flac",
	".pdf": "application/pdf",
	".woff": "font/woff",
	".woff2": "font/woff2",
	".ttf": "font/ttf",
	".otf": "font/otf",
	".vtt": "text/vtt; charset=utf-8",
	".glb": "model/gltf-binary",
	".gltf": "model/gltf+json",
};
const PRIVATE_SEGMENT = /(?:^|[-_.])(?:auth|credentials?|secrets?|tokens?|passwords?|private[-_]?keys?|api[-_]?keys?)(?:[-_.]|$)/i;
const MAX_PREVIEWS = 32;
const CSP =
	"default-src 'none'; script-src 'self' 'unsafe-inline' https: blob:; style-src 'self' 'unsafe-inline' https:; img-src 'self' data: blob: https:; media-src 'self' data: blob: https:; font-src 'self' data: https:; connect-src 'self' https: wss:; frame-src 'self' https: blob:; object-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'; worker-src 'none'";

type PreviewGrant = { projectId: string; scope?: ProjectFileAccessScope; projectRoot: string; canonicalRoot: string; previewRoot: string; host: string };

function assertPublicPath(root: string, path: string): void {
	assertProjectFilePathInsideRoot(root, path);
	const segments = relative(root, path).split(/[\\/]/);
	if (segments.some((segment) => !segment || segment.startsWith(".") || PRIVATE_SEGMENT.test(segment) || /[\x00-\x1f:]/.test(segment) || /[. ]$/.test(segment))) {
		throw new Error("PREVIEW_FILE_NOT_ALLOWED");
	}
}

function previewKind(mime: string): ProjectFilePreview["kind"] {
	if (mime.startsWith("text/html")) return "html";
	if (mime.startsWith("image/")) return "image";
	if (mime.startsWith("video/")) return "video";
	if (mime.startsWith("audio/")) return "audio";
	return mime === "application/pdf" ? "pdf" : "text";
}

/** Static files only. Each unguessable localhost hostname is an isolated preview origin. */
export class ProjectPreviewServer {
	private server?: Server;
	private starting?: Promise<number>;
	private closed = false;
	private readonly grants = new Map<string, PreviewGrant>();

	constructor(private readonly resolveBoundary: (projectId: string, scope?: ProjectFileAccessScope) => Promise<ProjectFileReadBoundary>) {}

	async preview(path: string, projectId: string, scope?: ProjectFileAccessScope): Promise<ProjectFilePreview> {
		if (this.closed) throw new Error("PREVIEW_CLOSED");
		if (typeof path !== "string" || !path.trim() || path.length > 32_768 || path.includes("\0")) throw new Error("INVALID_PREVIEW_PATH");
		const boundary = await this.resolveBoundary(projectId, scope);
		const canonicalPath = await resolveProjectFileReadPath(boundary, path);
		// Check both aliases and targets: a public-looking symlink must not publish .env/auth files.
		try {
			assertPublicPath(boundary.projectRoot, path);
		} catch {
			assertPublicPath(boundary.canonicalRoot, path);
		}
		assertPublicPath(boundary.canonicalRoot, canonicalPath);
		const mime = MIME_TYPES[extname(canonicalPath).toLowerCase()];
		if (!mime || !(await stat(canonicalPath)).isFile()) throw new Error("PREVIEW_FILE_NOT_ALLOWED");
		const previewRoot = dirname(canonicalPath);
		const port = await this.start();
		if (this.closed) throw new Error("PREVIEW_CLOSED");
		let grant = [...this.grants.values()].find((entry) => entry.projectId === projectId && entry.scope?.sessionId === scope?.sessionId && entry.scope?.folderPath === scope?.folderPath && entry.projectRoot === boundary.projectRoot && entry.canonicalRoot === boundary.canonicalRoot && entry.previewRoot === previewRoot);
		if (!grant) {
			grant = { projectId, scope: scope ? { projectId, sessionId: scope.sessionId, folderPath: scope.folderPath } : undefined, projectRoot: boundary.projectRoot, canonicalRoot: boundary.canonicalRoot, previewRoot, host: `${randomBytes(24).toString("hex")}.localhost:${port}` };
		}
		this.grants.delete(grant.host);
		this.grants.set(grant.host, grant);
		// ponytail: at most 32 preview roots per app; opening a 33rd revokes the oldest origin.
		while (this.grants.size > MAX_PREVIEWS) this.grants.delete(this.grants.keys().next().value!);
		return { url: `http://${grant.host}/${encodeURIComponent(basename(canonicalPath))}`, path, kind: previewKind(mime) };
	}

	private start(): Promise<number> {
		if (this.closed) return Promise.reject(new Error("PREVIEW_CLOSED"));
		if (this.starting) return this.starting;
		const server = createServer((request, response) => {
			void this.serve(request, response).catch(() => {
				// HTTP errors never include local paths, capability URLs, or raw filesystem errors.
				if (response.headersSent) response.destroy();
				else {
					response.writeHead(404);
					response.end("Preview unavailable");
				}
			});
		});
		this.server = server;
		server.requestTimeout = 15_000;
		server.headersTimeout = 10_000;
		server.keepAliveTimeout = 1_000;
		this.starting = new Promise<number>((resolvePort, reject) => {
			server.once("error", reject);
			server.listen(0, "127.0.0.1", () => {
				const address = server.address();
				if (!address || typeof address === "string") {
					reject(new Error("PREVIEW_START_FAILED"));
					return;
				}
				server.unref();
				resolvePort(address.port);
			});
		}).catch((error) => {
			this.starting = undefined;
			throw error;
		});
		return this.starting;
	}

	private async serve(request: IncomingMessage, response: ServerResponse): Promise<void> {
		response.setHeader("Cache-Control", "no-store");
		response.setHeader("X-Content-Type-Options", "nosniff");
		response.setHeader("Referrer-Policy", "no-referrer");
		response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
		response.setHeader("Content-Security-Policy", `${CSP}; sandbox allow-scripts allow-same-origin`);
		response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), display-capture=(), usb=(), serial=(), bluetooth=(), clipboard-read=(), clipboard-write=(), payment=()");
		const grant = this.grants.get(request.headers.host ?? "");
		if (!grant || this.closed || (request.headers.origin && request.headers.origin !== `http://${grant.host}`)) {
			response.writeHead(403);
			response.end("Forbidden");
			return;
		}
		if (request.method !== "GET" && request.method !== "HEAD") {
			response.writeHead(405, { Allow: "GET, HEAD" });
			response.end();
			return;
		}
		const rawPath = (request.url ?? "").split("?")[0];
		if (!rawPath.startsWith("/") || rawPath.startsWith("//") || rawPath.length > 8192) throw new Error("INVALID_PREVIEW_PATH");
		const decodedPath = decodeURIComponent(rawPath);
		if (decodedPath.includes("\\") || decodedPath.split("/").some((part) => part === "." || part === "..")) throw new Error("INVALID_PREVIEW_PATH");
		// A removed project or retargeted root immediately revokes existing URLs.
		const boundary = await this.resolveBoundary(grant.projectId, grant.scope);
		if (boundary.projectRoot !== grant.projectRoot || boundary.canonicalRoot !== grant.canonicalRoot || (await realpath(grant.previewRoot)) !== grant.previewRoot) throw new Error("PREVIEW_ROOT_CHANGED");
		const requestedPath = resolve(grant.previewRoot, `.${decodedPath}`);
		assertPublicPath(grant.previewRoot, requestedPath);
		const canonicalPath = await resolveProjectFileReadPath(boundary, requestedPath);
		assertPublicPath(grant.previewRoot, canonicalPath);
		const mime = MIME_TYPES[extname(canonicalPath).toLowerCase()];
		if (!mime) throw new Error("PREVIEW_FILE_NOT_ALLOWED");
		// CSP sandbox blocks plugin documents. Chromium's PDF viewer still runs inside the hardened guest.
		if (mime === "application/pdf") response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'self' chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai; style-src 'self' chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai; frame-src chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai; object-src 'self'; base-uri 'self'; form-action 'none'; frame-ancestors 'self'");
		const file = await open(canonicalPath, "r");
		try {
			const info = await file.stat();
			// Resolve after opening too, so a replaced link cannot leave us streaming an unchecked target.
			if (!info.isFile() || (await resolveProjectFileReadPath(boundary, canonicalPath)) !== canonicalPath) throw new Error("PREVIEW_FILE_NOT_ALLOWED");
			const current = await stat(canonicalPath);
			if (current.dev !== info.dev || current.ino !== info.ino) throw new Error("PREVIEW_FILE_CHANGED");
			const extension = extname(canonicalPath).toLowerCase();
			if (extension === ".csv" || extension === ".tsv") {
				// Read from the same authorized descriptor, never an unbounded readFile().
				const bytes = Buffer.alloc(TABLE_PREVIEW_LIMITS.bytes + 1);
				let length = 0;
				while (length < bytes.length) {
					const part = await file.read(bytes, length, bytes.length - length, length);
					if (part.bytesRead === 0) break;
					length += part.bytesRead;
				}
				const html = renderDelimitedPreview(bytes.subarray(0, length), extension === ".csv" ? "," : "\t", basename(canonicalPath));
				// Keep page-authored scripts blocked by CSP while allowing the host's
				// explicit, read-only executeJavaScript region extraction in this guest.
				response.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; sandbox allow-scripts allow-same-origin");
				response.setHeader("Content-Type", mime);
				// Ranges describe source bytes, not the generated HTML representation.
				response.setHeader("Accept-Ranges", "none");
				response.setHeader("Content-Length", Buffer.byteLength(html));
				response.writeHead(200);
				response.end(request.method === "HEAD" ? undefined : html);
				return;
			}
			let start = 0;
			let end = info.size - 1;
			const range = request.headers.range;
			if (range) {
				const match = /^bytes=(\d*)-(\d*)$/.exec(range);
				if (!match || (!match[1] && !match[2]) || match.slice(1).some((part) => part && !Number.isSafeInteger(Number(part)))) {
					response.writeHead(416, { "Content-Range": `bytes */${info.size}` });
					response.end();
					return;
				}
				if (match[1]) {
					start = Number(match[1]);
					end = match[2] ? Math.min(Number(match[2]), end) : end;
				} else start = Math.max(0, info.size - Number(match[2]));
				if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end || start >= info.size) {
					response.writeHead(416, { "Content-Range": `bytes */${info.size}` });
					response.end();
					return;
				}
				response.setHeader("Content-Range", `bytes ${start}-${end}/${info.size}`);
			}
			response.setHeader("Content-Type", mime);
			response.setHeader("Accept-Ranges", "bytes");
			response.setHeader("Content-Length", Math.max(0, end - start + 1));
			response.writeHead(range ? 206 : 200);
			if (request.method === "HEAD" || info.size === 0) {
				response.end();
				return;
			}
			// Stream from the authorized descriptor; large videos never become IPC/base64 buffers.
			const stream = file.createReadStream({ start, end, autoClose: false });
			await new Promise<void>((resolveStream, reject) => {
				response.once("close", () => {
					stream.destroy();
					resolveStream();
				});
				stream.once("error", reject);
				stream.pipe(response);
			});
		} finally {
			await file.close();
		}
	}

	async dispose(): Promise<void> {
		this.closed = true;
		this.grants.clear();
		await this.starting?.catch(() => {});
		if (this.server) {
			this.server.closeAllConnections();
			await new Promise<void>((resolveClose) => this.server!.close(() => resolveClose()));
		}
	}
}
