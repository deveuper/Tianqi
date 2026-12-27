/** Pi owns model options; only fill the missing official MiMo off wire field. */
export function mimoThinkingPayload(model, payload, thinking) {
	if (thinking !== "off" || model?.api !== "openai-completions" || model?.reasoning !== true || model?.thinkingLevelMap?.off === null || !/^mimo-/i.test(model?.id ?? "") || model?.compat?.thinkingFormat !== undefined || !payload || typeof payload !== "object" || Array.isArray(payload) || Object.hasOwn(payload, "thinking")) return undefined;
	let endpoint;
	try { endpoint = new URL(model.baseUrl); } catch { return undefined; }
	const official = ["api.xiaomimimo.com", "token-plan-cn.xiaomimimo.com", "token-plan-sgp.xiaomimimo.com", "token-plan-ams.xiaomimimo.com"];
	if (endpoint.protocol !== "https:" || !official.includes(endpoint.hostname) || endpoint.username || endpoint.password || endpoint.port || endpoint.search || endpoint.hash || !/^\/v1\/?$/.test(endpoint.pathname)) return undefined;
	return { ...payload, thinking: { type: "disabled" } };
}

export default function registerMoaProviderCompat(pi) {
	pi.on("before_provider_request", (event, ctx) => mimoThinkingPayload(ctx.model, event.payload, pi.getThinkingLevel()));
}
