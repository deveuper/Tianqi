import http from "node:http";
import type { LocalModelProfile, LocalRuntimeInspection, LocalRuntimeModel } from "../../shared/types/localModels";
import { endpointFor, loopbackUrl, record } from "./localModelValidation";

/** Native Node HTTP ignores desktop proxy/environment proxy and never follows redirects. */
export function localJson(urlString: string, body?: unknown, signal?: AbortSignal, timeout = 8000): Promise<unknown> {
	const url = new URL(loopbackUrl(urlString));
	return new Promise((resolve, reject) => {
		let deadline: ReturnType<typeof setTimeout>;
		const fail = (error: Error) => {
			clearTimeout(deadline);
			reject(error);
		};
		const serialized = body === undefined ? undefined : JSON.stringify(body);
		const req = http.request(url, { method: serialized === undefined ? "GET" : "POST", signal, headers: serialized === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(serialized) } }, (response) => {
			let bytes = 0;
			const chunks: Buffer[] = [];
			response.on("data", (chunk: Buffer) => {
				bytes += chunk.length;
				if (bytes > 4 * 1024 * 1024) {
					response.destroy();
					req.destroy(new Error("本地服务响应过大"));
				} else chunks.push(chunk);
			});
			response.on("error", fail);
			response.on("end", () => {
				clearTimeout(deadline);
				if ((response.statusCode ?? 500) < 200 || (response.statusCode ?? 500) >= 300) {
					reject(new Error(`本地服务 HTTP ${response.statusCode}`));
					return;
				}
				try {
					resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
				} catch {
					reject(new Error("本地服务返回的 JSON 无效"));
				}
			});
		});
		deadline = setTimeout(() => req.destroy(new Error("本地服务响应超时")), timeout);
		req.on("error", fail);
		req.end(serialized);
	});
}
export function ollamaEndpoint(profile: LocalModelProfile, path: string): string {
	return `${new URL(endpointFor(profile)).origin}/api/${path}`;
}
export async function inspectEndpoint(profile: LocalModelProfile, signal?: AbortSignal): Promise<LocalRuntimeInspection> {
	try {
		if (profile.engine === "ollama") {
			const tags = await localJson(ollamaEndpoint(profile, "tags"), undefined, signal);
			const ps = await localJson(ollamaEndpoint(profile, "ps"), undefined, signal);
			const loaded = new Set(record(ps) && Array.isArray(ps.models) ? ps.models.filter(record).map((item) => item.name) : []);
			const models: LocalRuntimeModel[] =
				record(tags) && Array.isArray(tags.models)
					? tags.models
							.filter(record)
							.filter((item) => typeof item.name === "string")
							.map((item) => ({ id: String(item.name), name: String(item.name), size: typeof item.size === "number" ? item.size : undefined, loaded: loaded.has(item.name) }))
					: [];
			return { reachable: true, models };
		}
		const router = profile.engine === "llamacpp" && profile.llamaMode === "router";
		const data = await localJson(router ? `${new URL(endpointFor(profile)).origin}/models` : `${endpointFor(profile).replace(/\/$/, "")}/models`, undefined, signal);
		if (!record(data) || !Array.isArray(data.data)) throw new Error("服务没有返回 OpenAI 模型列表");
		return {
			reachable: true,
			models: data.data
				.filter(record)
				.filter((item) => typeof item.id === "string")
				.map((item) => {
					const state = record(item.status) ? item.status.value : undefined;
					const modalities = record(item.architecture) ? item.architecture.input_modalities : undefined;
					return { id: String(item.id), name: String(item.id), loaded: router ? (state === "loaded" || state === "sleeping" ? true : state === "unloaded" ? false : undefined) : profile.engine === "llamacpp" ? true : undefined, vision: Array.isArray(modalities) ? modalities.includes("image") : undefined };
				}),
		};
	} catch (error) {
		if (signal?.aborted) throw error;
		return { reachable: false, models: [], error: String(error instanceof Error ? error.message : error) };
	}
}
