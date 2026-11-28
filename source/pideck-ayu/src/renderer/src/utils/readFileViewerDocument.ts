import type { ProjectFileAccessScope } from "../../../shared/types";
import { t } from "../i18n";
import { isBinaryExtension, isImageFile, isPdfFile } from "./isTextFile";

type FileViewInput = {
	filePath: string;
	mode?: "view" | "diff";
	fileAccessScope?: ProjectFileAccessScope;
	originalContent?: string;
	modifiedContent?: string;
	readContent: (path: string, maxBytes: number, scope?: ProjectFileAccessScope) => Promise<string>;
	readOriginalContent?: (path: string) => Promise<string>;
};

type FileViewResult = { kind: "text"; content: string; original: string } | { kind: "media"; base64: string };

/** Opening and refreshing share the same size limit, workspace scope and snapshot rules. */
export async function readFileViewerDocument(input: FileViewInput, maxBytes: number, files: Pick<NonNullable<Window["piDesktop"]>["files"], "pathsExist" | "readBase64"> | undefined): Promise<FileViewResult> {
	const { filePath, fileAccessScope } = input;
	const diff = input.mode === "diff";
	if (isBinaryExtension(filePath)) {
		if (!diff && (isImageFile(filePath) || isPdfFile(filePath)) && files?.readBase64) {
			const base64 = await files.readBase64(filePath, maxBytes, fileAccessScope);
			if (base64) return { kind: "media", base64 };
		}
		throw new Error(t("editor.binaryFileNotSupported", { ext: filePath.split(".").pop() ?? "" }));
	}
	const currentFile = input.modifiedContent ?? input.readContent(filePath, maxBytes, fileAccessScope);
	const beforeEdit = diff ? (input.originalContent ?? input.readOriginalContent?.(filePath).catch(() => "") ?? "") : "";
	const [content, original] = await Promise.all([currentFile, beforeEdit]);
	const size = Math.max(content.length, original.length);
	if (size > maxBytes) throw new Error(`FILE_TOO_LARGE:${size}:${maxBytes}`);
	// The text IPC represents a missing file and an empty file with the same string.
	// An intentionally empty historical snapshot does not require access to today's disk.
	if (!content && !diff && input.modifiedContent === undefined && /^(?:[A-Za-z]:[\\/]|\/|\\\\)/.test(filePath) && files?.pathsExist) {
		const [exists] = await files.pathsExist([filePath], fileAccessScope);
		if (!exists) throw new Error(t("editor.fileNotFound", { path: filePath }));
	}
	return { kind: "text", content, original };
}
