import { getI18nLocale } from "../../i18n";

const copy = {
	"zh-CN": { sections: "分区", create: "新建分区", rename: "重命名分区", move: "移动到分区", ungrouped: "未分区", name: "分区名称", copy: "复制", sessionId: "会话 ID", projectPath: "项目路径", logPath: "日志路径", reveal: "在资源管理器中打开", newWindow: "在新窗口打开", fork: "分支会话" },
	"en-US": {
		sections: "Sections",
		create: "New section",
		rename: "Rename section",
		move: "Move to section",
		ungrouped: "Ungrouped",
		name: "Section name",
		copy: "Copy",
		sessionId: "Session ID",
		projectPath: "Project path",
		logPath: "Log path",
		reveal: "Open in file manager",
		newWindow: "Open in new window",
		fork: "Fork session",
	},
};

/** Localized section and compact context-menu labels. */
export function sidebarSectionCopy() {
	return copy[getI18nLocale() === "zh-CN" ? "zh-CN" : "en-US"];
}
