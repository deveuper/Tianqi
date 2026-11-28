import { useCallback, useEffect, useRef } from "react";
import type { ProjectFileAccessScope } from "../../../shared/types";
import { desktopApi, isLanWeb } from "../desktopApi";
import { navigateTo } from "../components/app/BrowserPanel";
import { isPreviewableArtifact } from "../utils/browserPreview";
import { t } from "../i18n";

/** One file route for message links and the file tree; a late reply cannot reopen another project's drawer. */
export function useArtifactPreview(input: { projectId?: string; openBrowser: () => void; showError: (message: string) => void }) {
	const inputRef = useRef(input);
	inputRef.current = input;
	const sequence = useRef(0);
	useEffect(() => {
		sequence.current += 1;
	}, [input.projectId]);
	useEffect(
		() => () => {
			sequence.current += 1;
		},
		[],
	);
	return useCallback((path: string, scope?: ProjectFileAccessScope): boolean => {
		if (isLanWeb || !isPreviewableArtifact(path)) return false;
		const projectId = scope?.projectId ?? inputRef.current.projectId;
		if (!projectId) return false;
		const activeProject = inputRef.current.projectId;
		const request = ++sequence.current;
		void desktopApi.files
			.preview(path, { ...scope, projectId })
			.then((result) => {
				if (sequence.current !== request || inputRef.current.projectId !== activeProject) return;
				navigateTo(result.url, { path: result.path, projectId, ...(scope ? { scope } : {}) });
				inputRef.current.openBrowser();
			})
			.catch((error: unknown) => {
				if (sequence.current === request) inputRef.current.showError(t("browserPreview.openFailed", { error: error instanceof Error ? error.message : String(error) }));
			});
		return true;
	}, []);
}
