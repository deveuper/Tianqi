/**
 * 公告源 URL 清单（无服务器拉取模式）—— 主进程与单测共用，禁止 import 运行时层。
 *
 * 只读取本产品公开站点与同一份文件的 GitHub 原文，不需要私有仓库 token。
 * 源顺序：GitHub Pages → 自有 Pages 仓库原文。
 */

/** Cache ownership is independent from the upstream desktop update source. */
export const ANNOUNCEMENT_FEED_ID = "deveuper/Pi-DeveAgent";

/** 公告源文件名（仓库根目录）。 */
export const ANNOUNCEMENT_FILE_NAME = "announcements.json";

/** 公告源分支：main（公告只随主干发布，dev 不承载公告）。 */
export const ANNOUNCEMENT_BRANCH = "main";

/** 自有产品站点的公开公告。 */
export const ANNOUNCEMENT_PAGES_URL = `https://deveuper.github.io/Pi-DeveAgent/${ANNOUNCEMENT_FILE_NAME}`;

/** 与站点同一份生成文件的 GitHub 原文备选源。 */
export const ANNOUNCEMENT_RAW_URL = `https://raw.githubusercontent.com/deveuper/Deveuper.github.io/${ANNOUNCEMENT_BRANCH}/Pi-DeveAgent/${ANNOUNCEMENT_FILE_NAME}`;

/** 公告直接读取生成 JSON 原文。 */
export type AnnouncementSourceKind = "plain";

/** 公告源描述：URL + 响应格式，拉取侧按 kind 决定是否解包。 */
export interface AnnouncementSource {
	url: string;
	kind: AnnouncementSourceKind;
}

/**
 * 完整源列表（按序尝试，任一成功即止）。
 * 站点失败（网络不可达/结构异常）自动落到自有 GitHub 原文。
 */
export const ANNOUNCEMENT_SOURCES: readonly AnnouncementSource[] = [
	{ url: ANNOUNCEMENT_PAGES_URL, kind: "plain" },
	{ url: ANNOUNCEMENT_RAW_URL, kind: "plain" },
];
