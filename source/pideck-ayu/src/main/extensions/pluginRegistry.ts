import { devNull } from "node:os";
import { join } from "node:path";

export const OFFICIAL_NPM_REGISTRY = "https://registry.npmjs.org/";
const MIRROR = "https://registry.npmmirror.com/";
export type PluginRegistryUrl = typeof OFFICIAL_NPM_REGISTRY | typeof MIRROR;

export function pluginRegistryUrl(setting: unknown): PluginRegistryUrl {
	return setting === "npmmirror" ? MIRROR : OFFICIAL_NPM_REGISTRY;
}

/** Only modify the plugin command's environment. Pi passes it on to npm. */
export function pluginRegistryEnv(base: NodeJS.ProcessEnv, registry: PluginRegistryUrl, wsl = false): NodeJS.ProcessEnv {
	const env = { ...base };
	const mirror = registry === MIRROR;
	for (const key of Object.keys(env)) {
		// Windows can otherwise prefer an inherited uppercase setting over our lowercase one.
		if (/^npm_config_registry$/i.test(key) || (mirror && /^(?:node_auth_token|npm_token|npm_auth.*|npm_config_(?:userconfig|globalconfig|.*(?:auth|token|password|username|certfile|keyfile).*))$/i.test(key))) {
			delete env[key];
		}
	}
	const overrides: NodeJS.ProcessEnv = { npm_config_registry: registry };
	if (mirror) {
		// Anonymous mirror access. npm requires distinct paths for these two config layers.
		const empty = wsl ? "/dev/null" : devNull;
		overrides.npm_config_userconfig = empty;
		overrides.npm_config_globalconfig = wsl ? "/dev/null/npmrc" : join(empty, "npmrc");
	}
	if (wsl) {
		const inherited = env.WSLENV?.split(":").filter((entry) => entry && !Object.hasOwn(overrides, entry.split("/")[0].toLowerCase())) ?? [];
		env.WSLENV = [...inherited, ...Object.keys(overrides).map((key) => `${key}/u`)].join(":");
	}
	return Object.assign(env, overrides);
}
