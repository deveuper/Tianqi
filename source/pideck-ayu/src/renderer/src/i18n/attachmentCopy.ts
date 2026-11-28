import { getI18nLocale } from "../i18n";

const copy = {
	replaceImage: ["替换图片", "Replace image"],
	replaceFile: ["替换文件或文件夹", "Replace file or folder"],
	removeFile: ["移除引用", "Remove reference"],
	imageOnly: ["请选择 PNG、JPEG、GIF 或 WebP 图片", "Choose a PNG, JPEG, GIF or WebP image"],
	imageReadFailed: ["无法读取所选图片", "Could not read the selected image"],
	imageSaveFailed: ["无法保存图片，请重试", "Could not save the image. Please try again"],
	attachments: ["附件，可左右滚动查看", "Attachments, scroll horizontally to review"],
	referencePositionChanged: ["输入位置已变化；图片已保留在附件栏", "The insertion position changed; the image was kept in the attachment bar"],
} satisfies Record<string, [string, string]>;

export function attachmentCopy(key: keyof typeof copy): string {
	return copy[key][getI18nLocale() === "zh-CN" ? 0 : 1];
}
