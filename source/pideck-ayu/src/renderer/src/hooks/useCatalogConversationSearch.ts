import { useEffect, useState } from "react";
import { SESSION_CONVERSATION_QUERY_LIMIT, type CatalogConversationSearchResult } from "../../../shared/types/sessionConversationSearch";
import { desktopApi } from "../desktopApi";

export function useCatalogConversationSearch(input: string, projectScope: string | undefined) {
	const query = input.trim();
	const enabled = projectScope !== undefined && query.length >= 2 && query.length <= SESSION_CONVERSATION_QUERY_LIMIT;
	const [response, setResponse] = useState<{ query: string; scope: string; result?: CatalogConversationSearchResult }>();
	useEffect(() => {
		// Release old snippets as soon as the query is cleared or its scope changes.
		setResponse(undefined);
		if (!enabled || projectScope === undefined) return;
		let current = true;
		const timer = window.setTimeout(() => {
			const projectIds: string[] = JSON.parse(projectScope);
			void desktopApi.sessions.searchConversationBodies(projectIds, query).then(
				(result) => { if (current) setResponse({ query, scope: projectScope, result }); },
				() => { if (current) setResponse({ query, scope: projectScope }); },
			);
		}, 300);
		return () => {
			current = false;
			window.clearTimeout(timer);
		};
	}, [enabled, projectScope, query]);
	const settled = response?.query === query && response.scope === projectScope ? response : undefined;
	return {
		result: enabled ? settled?.result : undefined,
		searching: enabled && !settled,
		failed: enabled && !!settled && !settled.result,
	};
}
