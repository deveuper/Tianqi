import { LOCAL_MODEL_PRESETS } from "./localModelProviders";
import { CC_SWITCH_PROVIDER_PRESETS } from "./ccSwitchProviderPresets";
import { normalizeProviderApiKeyUrl } from "./providerApiKeyUrl";

/** Bundled brand and generic marks available for provider-card personalization. */
export const PROVIDER_ICON_CHOICES = [
	"server",
	"9527code",
	"a6api",
	"aicodemirror",
	"aicodewith",
	"aicoding",
	"aigocode",
	"aihubmix",
	"amux",
	"anthropic",
	"apikeyfun",
	"apinebula",
	"atlascloud",
	"byteplus",
	"ccsub",
	"cherryin",
	"claudecn",
	"code0",
	"crazyrouter",
	"cubence",
	"deepseek",
	"eflowcode",
	"etok",
	"fenno",
	"fluxa",
	"google",
	"huoshan",
	"kimi",
	"longcat",
	"micu",
	"minimax",
	"modelscope",
	"novita",
	"nvidia",
	"ollama",
	"openai",
	"opencode",
	"openrouter",
	"packycode",
	"pipellm",
	"ppio",
	"qianwenai",
	"qiniu",
	"qwen",
	"qwencloud",
	"rc",
	"runapi",
	"shengsuanyun",
	"siliconflow",
	"soleapi",
	"soshow",
	"sssaicode",
	"stepfun",
	"subrouter",
	"sudocode",
	"sudocode-us",
	"teamorouter",
	"tencent",
	"xiaomimimo",
	"zetaapi",
	"zhipu",
	"lmstudio",
	"llamacpp",
	"bot",
	"box",
	"cloud",
	"code",
	"cpu",
	"database",
	"layers",
	"network",
	"sparkles",
	"terminal",
	"workflow",
	"zap",
] as const;
export type ProviderIconId = (typeof PROVIDER_ICON_CHOICES)[number];

export interface ProviderPreset {
	id: string;
	name: string;
	group: "official" | "relay" | "local" | "custom";
	baseUrl: string;
	api: "openai-completions" | "openai-responses" | "anthropic-messages" | "google-generative-ai";
	icon: string;
	docsUrl: string;
	/** A clean, static account/key portal; never derived from credentials or user aliases. */
	apiKeyUrl?: string;
	iconColor?: string;
	/** Structurally compatible with renderer ProviderCompat; shared must not import renderer types. */
	compat?: { supportsDeveloperRole?: boolean; supportsReasoningEffort?: boolean; supportsStrictMode?: boolean; thinkingFormat?: "deepseek" };
}

/**
 * Endpoint facts checked against the linked provider documentation on 2026-09-28.
 * Reference design: CC Switch (MIT), src/config/piProviderPresets.ts at
 * https://github.com/farion1231/cc-switch/tree/370d089be8bf2f7cd448d0beaa43c97c8a25782f
 * Presets are opt-in form defaults only: no keys, model catalog, capacity guesses or tracking links.
 * Unknown/model-specific reasoning flags remain absent so Pi's actual model catalog owns them.
 */
export const MAGPIE_URL = "http://127.0.0.1:3425/v1";
// Per Magpie's local gateway protocol, this is a public client name, not a credential.
export const MAGPIE_CLIENT = "magpie-tianqi";

export function presetGatewayKey(current: string, previous: string, next: string): string {
	if (next === MAGPIE_URL && previous !== next) return MAGPIE_CLIENT;
	if (previous === MAGPIE_URL && previous !== next) return "";
	return current;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
	{
		id: "openai",
		name: "OpenAI",
		group: "official",
		baseUrl: "https://api.openai.com/v1",
		api: "openai-responses",
		icon: "openai",
		docsUrl: "https://developers.openai.com/api/reference/resources/responses/methods/create",
		apiKeyUrl: "https://platform.openai.com/api-keys",
	},
	{
		id: "anthropic",
		name: "Anthropic / Claude",
		group: "official",
		baseUrl: "https://api.anthropic.com",
		api: "anthropic-messages",
		icon: "anthropic",
		docsUrl: "https://platform.claude.com/docs/en/api/messages",
		apiKeyUrl: "https://console.anthropic.com/settings/keys",
	},
	{
		id: "google",
		name: "Google / Gemini",
		group: "official",
		baseUrl: "https://generativelanguage.googleapis.com/v1beta",
		api: "google-generative-ai",
		icon: "google",
		docsUrl: "https://ai.google.dev/gemini-api/docs",
		apiKeyUrl: "https://aistudio.google.com/app/apikey",
	},
	{
		id: "deepseek",
		name: "DeepSeek",
		group: "official",
		baseUrl: "https://api.deepseek.com/v1",
		api: "openai-completions",
		icon: "deepseek",
		docsUrl: "https://api-docs.deepseek.com/",
		apiKeyUrl: "https://platform.deepseek.com/api_keys",
		compat: { supportsDeveloperRole: false },
	},
	{
		id: "moonshot",
		name: "Moonshot / Kimi",
		group: "official",
		baseUrl: "https://api.moonshot.cn/v1",
		api: "openai-completions",
		icon: "kimi",
		docsUrl: "https://platform.kimi.com/docs/get-api-key",
		apiKeyUrl: "https://platform.kimi.com/console/api-keys",
		compat: { supportsDeveloperRole: false },
	},
	{
		id: "qwen",
		name: "Qwen / 百炼（中国大陆）",
		group: "official",
		baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
		api: "openai-completions",
		icon: "qwen",
		docsUrl: "https://help.aliyun.com/zh/model-studio/base-url",
		apiKeyUrl: "https://platform.qianwenai.com/home/api-keys",
		compat: { supportsDeveloperRole: false },
	},
	{
		id: "zhipu",
		name: "智谱 GLM（通用 API）",
		group: "official",
		baseUrl: "https://open.bigmodel.cn/api/paas/v4",
		api: "openai-completions",
		icon: "zhipu",
		docsUrl: "https://docs.bigmodel.cn/cn/guide/develop/http/introduction",
	},
	{
		id: "zhipu-coding",
		name: "智谱 GLM Coding Plan",
		group: "official",
		baseUrl: "https://open.bigmodel.cn/api/coding/paas/v4",
		api: "openai-completions",
		icon: "zhipu",
		docsUrl: "https://docs.bigmodel.cn/cn/coding-plan/quick-start",
		apiKeyUrl: "https://www.bigmodel.cn/claude-code",
	},
	{
		id: "volcengine-coding-plan-responses",
		name: "火山方舟 Coding Plan（Responses）",
		group: "official",
		baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
		api: "openai-responses",
		icon: "huoshan",
		docsUrl: "https://docs.volcengine.com/docs/ark/coding-plan-personal-ai-zcode",
		apiKeyUrl: "https://www.volcengine.com",
	},
	{
		id: "volcengine-coding-plan-chat",
		name: "火山方舟 Coding Plan（Chat）",
		group: "official",
		baseUrl: "https://ark.cn-beijing.volces.com/api/coding/v3",
		api: "openai-completions",
		icon: "huoshan",
		docsUrl: "https://docs.volcengine.com/docs/ark/coding-plan-personal-ai-zcode",
		apiKeyUrl: "https://www.volcengine.com",
	},
	{
		id: "volcengine-coding-plan-anthropic",
		name: "火山方舟 Coding Plan（Anthropic）",
		group: "official",
		baseUrl: "https://ark.cn-beijing.volces.com/api/coding",
		api: "anthropic-messages",
		icon: "huoshan",
		docsUrl: "https://docs.volcengine.com/docs/ark/coding-plan-personal-ai-zcode",
	},
	{
		id: "minimax-cn",
		name: "MiniMax（中国大陆）",
		group: "official",
		baseUrl: "https://api.minimax.cn/v1",
		api: "openai-completions",
		icon: "minimax",
		docsUrl: "https://platform.minimax.cn/docs/api-reference/text-openai-api",
		apiKeyUrl: "https://platform.minimax.cn/subscribe/token-plan",
	},
	{
		id: "minimax",
		name: "MiniMax（国际）",
		group: "official",
		baseUrl: "https://api.minimax.io/v1",
		api: "openai-completions",
		icon: "minimax",
		docsUrl: "https://platform.minimax.io/docs/api-reference/text-openai-api",
		apiKeyUrl: "https://platform.minimax.io/subscribe/coding-plan",
	},
	{
		id: "xiaomi-mimo-chat",
		name: "小米 MiMo（Chat）",
		group: "official",
		baseUrl: "https://api.xiaomimimo.com/v1",
		api: "openai-completions",
		icon: "xiaomimimo",
		docsUrl: "https://mimo.mi.com/platform/docs/en-US/api/chat/openai-api",
		apiKeyUrl: "https://platform.xiaomimimo.com/console/api-keys",
	},
	// Apply MiMo Chat defaults to the effective endpoint at probe/save time. A preset
	// can be edited into a relay or Responses connection before the first save.
	...(["cn", "sgp", "ams"] as const).map(
		(region): ProviderPreset => ({
			id: region === "cn" ? "cc-token-plan-cn-xiaomimimo-com-openai-completions" : `xiaomi-mimo-token-plan-${region}`,
			name: `小米 MiMo Token Plan（${{ cn: "中国", sgp: "新加坡", ams: "欧洲" }[region]} · ${region.toUpperCase()}）`,
			group: "official",
			baseUrl: `https://token-plan-${region}.xiaomimimo.com/v1`,
			api: "openai-completions",
			icon: "xiaomimimo",
			iconColor: "#000000",
			docsUrl: "https://github.com/XiaomiMiMo/awesome-mimo-agent/blob/main/docs/pi_mono.md",
			apiKeyUrl: "https://platform.xiaomimimo.com/console/plan-manage",
		}),
	),
	{
		id: "xiaomi-mimo-responses",
		name: "小米 MiMo（Responses）",
		group: "official",
		baseUrl: "https://api.xiaomimimo.com/v1",
		api: "openai-responses",
		icon: "xiaomimimo",
		docsUrl: "https://platform.xiaomimimo.com/docs/en-US/news/v2.5-tts-release",
		apiKeyUrl: "https://platform.xiaomimimo.com/console/api-keys",
	},
	{
		id: "volcengine-agent-plan",
		name: "火山方舟 Agent Plan（填写专属地址）",
		group: "official",
		baseUrl: "",
		api: "openai-responses",
		icon: "huoshan",
		docsUrl: "https://docs.volcengine.com/docs/ark/agent-plan-personal-faq",
	},
	{
		id: "opencode-go-chat",
		name: "OpenCode Go（Chat Completions）",
		group: "official",
		baseUrl: "https://opencode.ai/zen/go/v1",
		api: "openai-completions",
		icon: "opencode",
		docsUrl: "https://dev.opencode.ai/docs/go/",
		apiKeyUrl: "https://opencode.ai/go",
	},
	{
		id: "opencode-go-responses",
		name: "OpenCode Go（Responses）",
		group: "official",
		baseUrl: "https://opencode.ai/zen/go/v1",
		api: "openai-responses",
		icon: "opencode",
		docsUrl: "https://dev.opencode.ai/docs/go/",
		apiKeyUrl: "https://opencode.ai/go",
	},
	{
		id: "opencode-go-anthropic",
		name: "OpenCode Go（Anthropic Messages）",
		group: "official",
		baseUrl: "https://opencode.ai/zen/go/v1",
		api: "anthropic-messages",
		icon: "opencode",
		docsUrl: "https://dev.opencode.ai/docs/go/",
		apiKeyUrl: "https://opencode.ai/go",
	},
	{
		id: "magpie",
		name: "Magpie",
		group: "local",
		baseUrl: MAGPIE_URL,
		api: "openai-completions",
		icon: "server",
		docsUrl: "https://github.com/yetone/magpie/blob/main/docs/integrating.md",
	},
	{
		id: "openrouter",
		name: "OpenRouter",
		group: "relay",
		baseUrl: "https://openrouter.ai/api/v1",
		api: "openai-completions",
		icon: "openrouter",
		docsUrl: "https://openrouter.ai/docs/quickstart",
		apiKeyUrl: "https://openrouter.ai/keys",
	},
	{
		id: "siliconflow",
		name: "SiliconFlow / 硅基流动",
		group: "relay",
		baseUrl: "https://api.siliconflow.cn/v1",
		api: "openai-completions",
		icon: "siliconflow",
		docsUrl: "https://docs.siliconflow.cn/docs/api/chat-completions-post",
		apiKeyUrl: "https://cloud.siliconflow.cn/account/ak",
	},
	...LOCAL_MODEL_PRESETS.map(
		(preset): ProviderPreset => ({
			id: preset.id,
			name: preset.name,
			group: "local",
			baseUrl: preset.baseUrl,
			api: preset.api,
			icon: preset.id === "lm-studio" ? "lmstudio" : preset.id === "llama-cpp" ? "llamacpp" : "ollama",
			docsUrl: preset.docs,
			// Preserve the existing local-server form default; users can opt into strict tools.
			compat: { supportsStrictMode: false },
		}),
	),
	{
		id: "custom-chat",
		name: "OpenAI Chat Completions",
		group: "custom",
		baseUrl: "",
		api: "openai-completions",
		icon: "openai",
		docsUrl: "https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create",
	},
	{
		id: "custom-responses",
		name: "OpenAI Responses",
		group: "custom",
		baseUrl: "",
		api: "openai-responses",
		icon: "openai",
		docsUrl: "https://developers.openai.com/api/reference/resources/responses/methods/create",
	},
	{
		id: "custom-anthropic",
		name: "Anthropic Messages",
		group: "custom",
		baseUrl: "",
		api: "anthropic-messages",
		icon: "anthropic",
		docsUrl: "https://platform.claude.com/docs/en/api/messages",
	},
	...CC_SWITCH_PROVIDER_PRESETS,
];

/** Prefer an explicit validated page; otherwise resolve only bundled sites by endpoint identity. */
export function resolveProviderApiKeyUrl(baseUrl: string, customUrl?: unknown): string | undefined {
	if (customUrl !== undefined && typeof customUrl !== "string") return undefined;
	if (customUrl?.trim()) return normalizeProviderApiKeyUrl(customUrl);
	let endpoint: URL;
	try {
		endpoint = new URL(baseUrl.trim());
	} catch {
		return undefined;
	}
	if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password) return undefined;

	let best: { url: string; pathScore: number; portalScore: number } | undefined;
	for (const preset of PROVIDER_PRESETS) {
		if (!preset.baseUrl || preset.group === "local" || preset.group === "custom") continue;
		const known = new URL(preset.baseUrl);
		if (endpoint.host !== known.host) continue;
		const path = known.pathname.replace(/\/+$/, "");
		const pathScore = endpoint.pathname === path || endpoint.pathname.startsWith(`${path}/`) ? path.length : 0;
		const destination = preset.apiKeyUrl ?? preset.docsUrl;
		// On a bare API host prefer an actual key page over a subscription/signup page.
		const portalScore = preset.apiKeyUrl ? (/\/(?:api[-_]?keys?|keys|interface-key|access-key|ak)(?:\/|$)/i.test(new URL(destination).pathname + new URL(destination).hash) ? 2 : 1) : 0;
		if (!best || pathScore > best.pathScore || (pathScore === best.pathScore && portalScore > best.portalScore)) {
			best = { url: destination, pathScore, portalScore };
		}
	}
	return best?.url;
}
