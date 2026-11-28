import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileSearchResult } from "../../../shared/types";
import { filterSnapshotResults } from "../utils/fileSearchFilter";

/**
 * 工作区文件搜索（issue #215）的渲染层状态域：
 * 拥有查询词、防抖调度、代次防竞态、与最近一次完整请求的快照。
 * UI 只消费返回值并转发输入事件，不持有搜索状态。
 */
export const FILE_SEARCH_DEBOUNCE_MS = 250;

type FileSearchSnapshot = {
	projectId: string;
	query: string;
	results: FileSearchResult[];
};

export function useFileSearch(options: { projectId?: string }) {
	const { projectId } = options;
	const [query, setQuery] = useState("");
	const [snapshot, setSnapshot] = useState<FileSearchSnapshot | null>(null);
	const [settled, setSettled] = useState<{ projectId: string; query: string } | null>(null);
	// 代次计数：每次新请求递增；旧请求返回时因代次不匹配被丢弃，
	// 防止慢扫描（主进程最长可跑 8s）覆盖新结果（同 #159 files:list 的防竞态思路）。
	const requestSeqRef = useRef(0);

	const searchNow = useCallback(
		async (rawQuery: string) => {
			const trimmed = rawQuery.trim().toLowerCase();
			if (trimmed.length === 0) {
				// 空查询 = 退出搜索态：清结果、放快照，避免下次搜索还命中过期引用
				requestSeqRef.current += 1;
				setSnapshot(null);
				setSettled(null);
				return;
			}
			if (!projectId) return;
			const seq = ++requestSeqRef.current;
			try {
				const list = await window.piDesktop.files.search(projectId, trimmed);
				if (seq !== requestSeqRef.current) return; // 迟到的旧请求：静默丢弃
				setSnapshot({ projectId, query: trimmed, results: list });
			} catch {
				// 主进程记录错误。仍可显示属于当前项目和查询的旧命中。
			} finally {
				if (seq === requestSeqRef.current) setSettled({ projectId, query: trimmed });
			}
		},
		[projectId],
	);

	// 防抖期间可过滤同一项目的前缀快照，旧项目或不相干的结果不会进入可选列表。
	useEffect(() => {
		if (query.trim().length === 0) {
			void searchNow("");
			return;
		}
		if (!projectId) return;
		const timer = setTimeout(() => void searchNow(query), FILE_SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [query, projectId, searchNow]);

	// 卸载时作废在途请求，防止 setState 到已卸载组件
	useEffect(
		() => () => {
			requestSeqRef.current += 1;
		},
		[],
	);

	/**
	 * 展示列表：查询是快照查询的前缀时走前端过滤（零延迟），
	 * 否则用服务端结果；无结果时为 null（UI 显示扫描中/空态）。
	 */
	const displayResults = useMemo<FileSearchResult[] | null>(() => {
		return snapshot && snapshot.projectId === projectId ? filterSnapshotResults(snapshot, query) : null;
	}, [projectId, query, snapshot]);
	const normalizedQuery = query.trim().toLowerCase();
	const isSearching = Boolean(projectId && normalizedQuery && (settled?.projectId !== projectId || settled.query !== normalizedQuery));

	/** 清空搜索框并退出搜索态（Esc / 关闭按钮） */
	const clearSearch = useCallback(() => setQuery(""), []);

	return { query, setQuery, results: displayResults, isSearching, clearSearch, searchNow };
}
