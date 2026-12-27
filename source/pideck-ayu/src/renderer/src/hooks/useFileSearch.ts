import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FileSearchResult } from "../../../shared/types";
import { filterSnapshotResults } from "../utils/fileSearchFilter";

/**
 * 工作区文件搜索（issue #215）的渲染层状态域：
 * 拥有查询词、防抖调度、代次防竞态、与最近一次完整请求的快照。
 * UI 只消费返回值并转发输入事件，不持有搜索状态。
 */
export const FILE_SEARCH_DEBOUNCE_MS = 250;

type SearchTarget = { projectId: string; projectRoot: string };
type FileSearchSnapshot = {
	target: SearchTarget;
	query: string;
	results: FileSearchResult[];
};

export function useFileSearch(options: { projectId?: string; projectRoot?: string }) {
	const { projectId, projectRoot } = options;
	// 编辑项目可以保留 ID 并更换根目录。切换目标时立即隔离旧快照，不等防抖结束。
	const target = useMemo(() => (projectId && projectRoot ? { projectId, projectRoot } : null), [projectId, projectRoot]);
	const [query, setQuery] = useState("");
	const [snapshot, setSnapshot] = useState<FileSearchSnapshot | null>(null);
	const [settled, setSettled] = useState<{ target: SearchTarget; query: string } | null>(null);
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
			if (!target) return;
			const seq = ++requestSeqRef.current;
			try {
				const list = await window.piDesktop.files.search(target.projectId, trimmed);
				if (seq !== requestSeqRef.current) return; // 迟到的旧请求：静默丢弃
				setSnapshot({ target, query: trimmed, results: list });
			} catch {
				// 主进程记录错误。仍可显示属于当前项目和查询的旧命中。
			} finally {
				if (seq === requestSeqRef.current) setSettled({ target, query: trimmed });
			}
		},
		[target],
	);

	// 防抖期间可过滤同一项目的前缀快照，旧项目或不相干的结果不会进入可选列表。
	useEffect(() => {
		if (query.trim().length === 0) {
			void searchNow("");
			return;
		}
		if (!target) return;
		const timer = setTimeout(() => void searchNow(query), FILE_SEARCH_DEBOUNCE_MS);
		return () => clearTimeout(timer);
	}, [query, target, searchNow]);

	// 切换目标或卸载时作废在途请求
	useEffect(
		() => () => {
			requestSeqRef.current += 1;
		},
		[target],
	);

	/**
	 * 展示列表：查询是快照查询的前缀时走前端过滤（零延迟），
	 * 否则用服务端结果；无结果时为 null（UI 显示扫描中/空态）。
	 */
	const displayResults = useMemo<FileSearchResult[] | null>(() => {
		return snapshot && snapshot.target === target ? filterSnapshotResults(snapshot, query) : null;
	}, [target, query, snapshot]);
	const normalizedQuery = query.trim().toLowerCase();
	const isSearching = Boolean(target && normalizedQuery && (settled?.target !== target || settled.query !== normalizedQuery));

	/** 清空搜索框并退出搜索态（Esc / 关闭按钮） */
	const clearSearch = useCallback(() => setQuery(""), []);

	return { query, setQuery, results: displayResults, isSearching, clearSearch, searchNow };
}
