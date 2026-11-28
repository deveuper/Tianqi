import { getI18nLocale } from "../i18n";

export function unsupportedAgentEditionCopy(): string {
	return getI18nLocale() === "zh-CN" ? "本版仅支持 Pi Agent，此会话不可继续运行" : "This edition supports Pi Agent only. This session cannot continue running.";
}
