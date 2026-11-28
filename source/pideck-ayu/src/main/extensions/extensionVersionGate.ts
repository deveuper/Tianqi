/**
 * 扩展白名单模式（--no-extensions + 逐条 -e 注入）的版本门槛。
 *
 * 门槛依据（来自 pi 官方仓库 README 历史 tag 考证）：
 * - v0.40.0 起 README 已有 `--extension <path>, -e` 与 `--no-extensions`（仅文件路径语义）；
 * - v0.60.0 起 `-e, --extension <source>` 文档化为 "Load extension from path, npm, or git"，
 *   目录 / npm 包源语义正式化——白名单注入的正是这类路径。
 * 因此低于 0.60 的老版本对 -e 目录/包源的行为未定义，可能报 unknown option 或 path not found，
 * 造成 RPC 启动失败；高于等于 0.60 的版本均可安全使用白名单。
 */
export const MIN_PI_MINOR_VERSION_FOR_EXTENSION_WHITELIST = 60;

/**
 * 技能白名单模式（--no-skills + 逐条 --skill 注入）的版本门槛。
 *
 * 门槛依据（来自 pi 官方 CHANGELOG 考证）：
 * - 技能系统（含 --no-skills）自 0.52.0 起可用（0.52 修复 interactive 模式不加载问题）；
 * - `--skill <path>` CLI 参数自 0.50.0 起提供；
 * 保守沿用 60 与扩展白名单同一门槛，低于 0.60 的老版本不启用白名单、恢复默认发现，
 * 保证 RPC 启动行为与未启用时一致（禁用不生效但绝不启动失败）。
 */
export const MIN_PI_MINOR_VERSION_FOR_SKILL_WHITELIST = 60;

/**
 * 提示词模板白名单模式（--no-prompt-templates + 逐条 --prompt-template 注入）的版本门槛。
 * `--prompt-template` 与 `--no-prompt-templates` 与 --skill/--no-skills 同批引入
 * （pi 0.50.0 的 CLI flags，CHANGELOG #645），保守沿用 60 与扩展/技能同一门槛。
 */
export const MIN_PI_MINOR_VERSION_FOR_PROMPT_WHITELIST = 60;

/**
 * 解析历史 0.x 功能门槛的兼容级别；不是用于展示的真实次版本号。
 * 0.x 保留次版本号；1.x+ 已越过所有 0.x 门槛，返回有限上界以兼容现有缓存和事件。
 * 无法验证的版本返回 null，不能凭不完整输出授权项目资源加载。
 */
export function parsePiMinorVersion(version: string | null | undefined): number | null {
	if (!version) return null;
	const match = /^v?(\d+)\.(\d+)(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.exec(version.trim());
	if (!match) return null;
	const major = Number(match[1]);
	const minor = Number(match[2]);
	if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor)) return null;
	return major > 0 ? Number.MAX_SAFE_INTEGER : minor;
}
