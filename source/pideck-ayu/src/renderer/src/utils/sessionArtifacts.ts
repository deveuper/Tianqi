import type { ChatMessage } from "../../../shared/types";
import { getToolFilePath } from "../components/app/AppUtils";
import { isPreviewableArtifact } from "./browserPreview";
import { resolveFileLinkPath } from "./filePathLinks";

export function getWrittenArtifactPath(message: ChatMessage, baseDir?: string, projectRoot?: string): string | undefined {
	if (message.role !== "tool" || message.meta?.status !== "done" || message.meta?.isError || !/^(?:write|edit|create_file|write_file|edit_file)$/i.test(String(message.meta?.toolName ?? ""))) return undefined;
	const path = getToolFilePath(message.meta?.args);
	return path && isPreviewableArtifact(path) ? (resolveFileLinkPath(path, baseDir, projectRoot) ?? undefined) : undefined;
}

/** Bounded list of renderable files from completed writes in the loaded conversation. */
export function collectSessionArtifacts(messages: readonly ChatMessage[], baseDir?: string, projectRoot?: string): string[] {
	const paths = new Set<string>();
	for (let i = messages.length - 1; i >= 0 && paths.size < 100; i--) {
		const path = getWrittenArtifactPath(messages[i], baseDir, projectRoot);
		if (path) paths.add(path);
	}
	return [...paths];
}
