import { ChevronRight, ChevronsDownUp, Ellipsis, Filter, FolderPlus, Plus, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { useAtomValue } from "jotai";
import type { Project, WorktreeEntry } from "../../../../shared/types";
import type { SidebarController } from "../../hooks/useSidebarController";
import { t } from "../../i18n";
import type { SidebarActions } from "./SidebarContent";
import { ActiveSessionsTree } from "./ActiveSessionsTree";
import { SessionTree } from "./SessionTree";
import { WorktreeTree } from "./WorktreeTree";
import { isLiveRuntimeStatus } from "../../utils/sessionCommands";
import { sessionDisplayName } from "../../utils/sessionDisplayName";
import { displayProjectDirectoryName, isChatProject } from "../../rendererUtils";
import { sessionRuntimeUiByIdAtom } from "../../atoms/session-atoms";
import { countPendingAsksForSessions } from "../../utils/askUi";
import type { AskRequestEntry } from "../../utils/askUi";
import { PendingAskBadge } from "./PendingAskBadge";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import { cn } from "../../lib/utils";
import type { useProjectSections } from "../../hooks/useProjectSections";
import { sidebarSectionCopy } from "./sidebarSectionCopy";
import { PROJECT_SECTION_DRAG_MIME, sectionSessionAssignments } from "../../../../shared/projectSectionMembership";
import { SESSION_TAB_DRAG_MIME } from "../../utils/sessionSplitEdge";
import type { SidebarProjectAppearance } from "../../../../shared/sidebarProjectAppearance";
import { ProjectSidebarIcon } from "./ProjectAppearanceDialog";
import { projectIsInSearchScope, sidebarKeywordMatches } from "./sidebarSearchScope";

/** Current workspace has a soft tint; the selected conversation keeps its stronger row highlight. */
// 根项目行保留折叠层级，但收窄左右留白，给窄侧栏中的目录名多留出可用宽度。
const treeRowClass = "group conversation relative flex min-h-8 w-full items-center gap-1.5 rounded-lg border border-transparent px-1 py-0 text-body text-foreground shadow-none transition-[background-color,border-color,box-shadow] duration-200 hover:border-border-subtle hover:bg-muted/60 hover:text-foreground";

/** 项目行右侧操作按钮的虚化模式：absolute 浮层，不参与布局（不挤压项目名文字），
 * 默认隐藏（pointer-events 一并关闭防误触），行 hover / 行内聚焦时显现。
 * 按钮浮层会盖住项目名：conversation-body 上 group-hover:pr-* 在 hover 时压出
 * 右侧留白——容器 right-1(4px) + pr-1(4px) + 三个 size-6 按钮(76px) + 8px 余量 = 92px，
 * 取 88px 让文本截断让位但保持可见（筛选 / + / ⋯ 共 3 个按钮常驻浮层）。
 * 与 SessionTree/WorktreeTree 同一策略：所有宽度统一让位，不能只依赖窄侧栏断点
 * （中等宽度下长项目名同样会延伸到按钮下方，表现为 + / ⋯ 叠在项目名文字上）。
 * 2027-01 用户反馈：整行淡出到透明会导致标题不可读，必须点击激活才能看到文字；
 * 压缩+截断只损失尾部文字，不影响辨认。 */
const dimmedActionsClass = "pointer-events-none absolute top-1/2 right-1 flex -translate-y-1/2 items-center gap-1 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100";

function matchesProject(project: Project, search: string, controller: SidebarController) {
	if (!search) return true;
	if (!projectIsInSearchScope(project, controller.searchScope ?? "all", controller.searchProjectId, controller.catalog.projects)) return false;
	// 搜索项目时把直属 worktree 视为同一工作区树，否则用户搜到 worktree 分支/会话
	// 后根项目会被过滤掉，导致结果实际存在却无法展开查看。
	const relatedProjects = controller.catalog.projects.filter((candidate) => candidate.id === project.id || candidate.worktreeParentId === project.id);
	if (controller.searchScope === "project-name") return relatedProjects.some((related) => sidebarKeywordMatches(displayProjectDirectoryName(related), search));
	return relatedProjects.some((related) => {
		if (sidebarKeywordMatches(`${related.name} ${related.path}`, search)) return true;
		if (controller.catalog.agents.some((agent) => agent.projectId === related.id && sidebarKeywordMatches(`${agent.title} ${agent.cwd} ${agent.sessionId ?? ""}`, search))) return true;
		return (controller.catalog.sessionsByProject[related.id] ?? []).some((session) => sidebarKeywordMatches(`${sessionDisplayName(session.title, session.forked) ?? session.title} ${session.preview} ${session.filePath ?? ""}`, search));
	});
}

/**
 * 统计某个项目（含其直属 worktree）下所有会话中待确认的 Ask 数量。
 *
 * 会话集合只能来自 catalog.sessionsByProject（懒加载，未加载的会话不参与统计），
 * 所以项目行与 Chat 标题栏共用这一处汇总逻辑，避免两处各写一份导致口径漂移。
 */
function countProjectPendingAsks(projectId: string, controller: SidebarController, sessionRuntimeUiById: Readonly<Record<string, { requests?: Record<string, AskRequestEntry> }>>): number {
	const relatedProjectIds = [projectId, ...controller.catalog.projects.filter((candidate) => candidate.worktreeParentId === projectId).map((candidate) => candidate.id)];
	const sessionIds = relatedProjectIds.flatMap((pid) => (controller.catalog.sessionsByProject[pid] ?? []).map((session) => session.id));
	return countPendingAsksForSessions(sessionIds, sessionRuntimeUiById);
}

export function ProjectTree(props: {
	controller: SidebarController;
	actions: SidebarActions;
	sections?: ReturnType<typeof useProjectSections>;
	projectAppearance?: Readonly<Record<string, SidebarProjectAppearance>>;
	currentProjectId?: string;
	currentSessionId?: string;
	worktreesByProject: Readonly<Record<string, readonly WorktreeEntry[]>>;
	branchByProject?: Readonly<Record<string, string | null | undefined>>;
	/** 正在删除的 worktree 路径集合（透传给 WorktreeTree 驱动淡出动画）。 */
	removingWorktreePaths?: ReadonlySet<string>;
}) {
	const [collapsedSections, setCollapsedSections] = useState<ReadonlySet<string>>(() => new Set());
	const [dropSectionId, setDropSectionId] = useState<string>();
	const sectionCopy = sidebarSectionCopy();
	const sessionRuntimeUiById = useAtomValue(sessionRuntimeUiByIdAtom);
	const allSessions = Object.values(props.controller.catalog.sessionsByProject).flat();
	const sectionAssignments = sectionSessionAssignments(props.sections?.sections ?? [], allSessions);
	const pinnedSessionIds = props.controller.pinnedSessionIds;
	const excludedSessionIds = new Set([...sectionAssignments.keys(), ...pinnedSessionIds]);
	const requestedPinnedProjects = useRef(new Set<string>());
	useEffect(() => {
		if (pinnedSessionIds.size === 0) return;
		const projectIds = props.controller.catalog.projects.map((project) => project.id).filter((id) => !requestedPinnedProjects.current.has(id));
		for (const id of projectIds) requestedPinnedProjects.current.add(id);
		if (projectIds.length) props.actions.sessions.ensureCatalogsLoaded(projectIds);
	}, [pinnedSessionIds, props.controller.catalog.projects, props.actions.sessions]);
	const pinnedProjects = props.controller.catalog.projects.map((project) => ({ project, sessions: (props.controller.catalog.sessionsByProject[project.id] ?? []).filter((session) => pinnedSessionIds.has(session.id)) })).filter(({ sessions }) => sessions.length > 0);
	const rootProjects = props.controller.catalog.projects.filter((project) => !project.worktreeParentId && matchesProject(project, props.controller.search.trim(), props.controller));
	const dragStart = (event: DragEvent<HTMLButtonElement>, projectId: string) => {
		if (props.controller.search.trim()) return;
		event.dataTransfer.effectAllowed = "move";
		event.dataTransfer.setData("text/plain", projectId);
		event.dataTransfer.setData(PROJECT_SECTION_DRAG_MIME, projectId);
		props.controller.startProjectDrag(projectId);
	};
	const drop = (event: DragEvent<HTMLButtonElement>, projectId: string) => {
		event.preventDefault();
		const source = event.dataTransfer.getData(PROJECT_SECTION_DRAG_MIME) || props.controller.drag.sourceProjectId;
		props.controller.finishProjectDrag();
		if (props.controller.search.trim()) return;
		if (source && source !== projectId) void props.actions.projects.reorder(source, projectId);
	};
	const dropIntoSection = (event: DragEvent<HTMLElement>, sectionId?: string) => {
		event.preventDefault();
		event.stopPropagation();
		setDropSectionId(undefined);
		const sessionId = event.dataTransfer.getData(SESSION_TAB_DRAG_MIME);
		const projectId = event.dataTransfer.getData(PROJECT_SECTION_DRAG_MIME) || props.controller.drag.sourceProjectId;
		if (sessionId) void props.sections?.moveSession(sessionId, sectionId);
		else if (projectId) void props.sections?.move(projectId, sectionId);
		props.controller.finishProjectDrag();
		props.actions.sessions.endDrag?.();
	};
	const acceptSectionDrop = (event: DragEvent<HTMLElement>, id: string) => {
		if (!event.dataTransfer.types.includes(PROJECT_SECTION_DRAG_MIME) && !event.dataTransfer.types.includes(SESSION_TAB_DRAG_MIME) && !props.controller.drag.sourceProjectId) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "move";
		setDropSectionId(id);
	};
	const renderProject = (project: Project) => {
		const collapsed = props.controller.isProjectCollapsed(project.id);
		const projectDirectoryName = displayProjectDirectoryName(project);
		const sourceFilter = props.controller.sourceFilterFor(project.id);
		const dragging = props.controller.drag.sourceProjectId === project.id;
		const dragOver = props.controller.drag.overProjectId === project.id;
		const rootProjectSessions = props.controller.catalog.sessionsByProject[project.id] ?? [];
		// 项目级「运行中」判定：任一 Agent 进程存活（starting/idle/running）即视为运行中。
		// 与 ActiveSessionsTree 活动页同源，保证折叠时的项目 tag 与展开后的子行状态一致。
		const hasLiveAgent = props.controller.catalog.agents.some((agent) => agent.projectId === project.id && isLiveRuntimeStatus(agent.status));
		// 统计该项目（及直属 worktree）所有会话中处于等待用户确认/回答的 Ask 数量
		const pendingAskCount = countProjectPendingAsks(project.id, props.controller, sessionRuntimeUiById);
		// 运行态属于具体会话，而不是项目容器；项目行只负责导航，避免多个 Agent 同时运行时
		// 项目头像出现无法指向目标会话的聚合动画。
		return (
			<div key={project.id} data-testid="project-group" data-project-id={project.id} className={cn("project-group mb-1.5", project.worktreeEnabled && "worktree-enabled")}>
				<div
					className={cn(treeRowClass, props.currentProjectId === project.id && "bg-bg-active/60", !props.controller.search.trim() && "project-draggable", dragging && "dragging opacity-60", dragOver && "drag-over ring-1 ring-border")}
					onContextMenu={(event) => {
						event.preventDefault();
						void props.controller.openMenu({ kind: "project", projectId: project.id, x: event.clientX, y: event.clientY });
					}}
				>
					<button
						type="button"
						className={cn("project-fold grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground", collapsed && "folded")}
						title={collapsed ? t("app.projectExpand") : t("app.projectCollapse")}
						aria-label={collapsed ? t("app.projectExpand") : t("app.projectCollapse")}
						onClick={() => props.controller.toggleProject(project.id)}
					>
						<ChevronRight size={14} className={cn("transition-transform", !collapsed && "rotate-90")} />
					</button>
					<button
						type="button"
						className="flex min-w-0 flex-1 items-center gap-1 py-0 pr-1 text-left"
						draggable={!props.controller.search.trim()}
						onDragStart={(event) => dragStart(event, project.id)}
						onDragOver={(event) => {
							if (props.controller.drag.sourceProjectId && props.controller.drag.sourceProjectId !== project.id) {
								event.preventDefault();
								props.controller.setProjectDropTarget(project.id);
							}
						}}
						onDragLeave={() => props.controller.setProjectDropTarget(undefined)}
						onDrop={(event) => drop(event, project.id)}
						onDragEnd={props.controller.finishProjectDrag}
						onClick={() => {
							// 项目主行同时承担选择和手风琴切换，让项目卡片本身保持唯一且明确的导航入口。
							props.controller.toggleProject(project.id);
							props.actions.projects.select(project.id);
						}}
					>
						<span className="grid size-5 shrink-0 place-items-center text-muted-foreground" aria-hidden="true">
							<ProjectSidebarIcon appearance={props.projectAppearance?.[project.id]} collapsed={collapsed} />
						</span>
						<div className="conversation-body min-w-0 flex-1 transition-[padding-right] group-hover:pr-[88px] group-focus-within:pr-[88px]">
							{/* 筛选 / + / ⋯ 共 3 个按钮常驻浮层，hover 时统一让位 88px。
                  twMerge 语义见 tests/sidebarNarrowRowActions.test.mjs 契约测试。 */}
							<div className="conversation-title flex min-w-0 items-center">
								{/* 项目名 + 运行态点合成一个截断单元：点紧跟文本而不是被 space-between
                    推到最右——旧布局下点在行尾，鼠标移入时会被右侧浮层按钮盖住。 */}
								<div className="flex min-w-0 flex-1 items-center gap-1">
									<strong className={`min-w-0 truncate font-medium${project.missing ? " text-muted-foreground" : ""}`}>{projectDirectoryName}</strong>
									{/* 待确认徽章：当项目下有会话等待用户输入/确认时醒目展示 */}
									<PendingAskBadge count={pendingAskCount} />
									{/* 折叠时项目行只剩名称，用黄色状态点提示该工作区仍有 Agent 进程在跑；
                      展开后子行自带状态点，不再重复提示。颜色与语义对齐 agent 行的 running 状态点（bg-warning）。 */}
									{collapsed && hasLiveAgent && <span className="size-1.5 shrink-0 rounded-full bg-warning" title={t("app.projectRunningHint")} aria-hidden="true" />}
								</div>
								{/* 目录已被删除/移动/未挂载：保留记录并标记，用户可右键移除或恢复目录 */}
								{project.missing && (
									<span className="shrink-0 rounded bg-destructive/10 px-1 text-[10px] font-medium leading-4 text-destructive" title={t("app.projectMissingHint")}>
										{t("app.projectMissing")}
									</span>
								)}
							</div>
							{/* 项目名称只承担导航信息；详细会话状态由下方的 Agent/历史会话行承担。 */}
						</div>
					</button>
					<div className={cn(dimmedActionsClass, "pr-1", props.controller.menu?.kind === "project" && props.controller.menu.projectId === project.id && "pointer-events-auto opacity-100")}>
						{/* 过滤历史记录入口：hover 常驻（右键菜单同款功能），筛选生效时高亮提示 */}
						<button
							type="button"
							className={cn("grid size-6 place-items-center rounded-md hover:bg-background/80", sourceFilter !== null ? "text-primary" : "text-muted-foreground hover:text-foreground")}
							title={t("menu.filterSessions")}
							aria-label={t("menu.filterSessions")}
							onClick={(event) => props.controller.openSourceFilter(project.id, event.clientX, event.clientY)}
						>
							<Filter size={12} />
						</button>
						{/* 新建会话入口外露为 + 号（hover 项目行可见），匿名会话保留在 ⋯ 菜单 */}
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label={t("app.newNormalSession")}
							title={t("app.newNormalSession")}
							onClick={(event) => {
								event.stopPropagation();
								void props.actions.sessions.createDraft(project.id);
							}}
						>
							<Plus className="size-3.5" aria-hidden="true" />
						</Button>
						{/* 三个点：把项目右键菜单变成可见入口，让用户知道项目行还有更多操作 */}
						<Button
							data-testid="project-more-actions"
							type="button"
							variant="ghost"
							size="icon-xs"
							aria-label={t("sidebar.moreActions")}
							title={t("sidebar.moreActions")}
							onClick={(event) => {
								event.stopPropagation();
								const rect = event.currentTarget.getBoundingClientRect();
								void props.controller.openMenu({ kind: "project", projectId: project.id, x: rect.right, y: rect.bottom });
							}}
						>
							<Ellipsis size={14} aria-hidden="true" />
						</Button>
					</div>
				</div>
				{!collapsed && (
					<div className={cn("relative mt-1 mr-1 space-y-0.5 pb-1", project.worktreeEnabled ? "ml-3 pl-2" : "ml-6 pl-0")}>
						{/* 展开内容不依赖当前选中项，项目切换只改变高亮，避免两棵会话树同时伸缩造成布局抖动。 */}
						{project.worktreeEnabled ? (
							<WorktreeTree
								project={project}
								controller={props.controller}
								actions={props.actions}
								currentSessionId={props.currentSessionId}
								sessions={rootProjectSessions}
								agents={props.controller.catalog.agents}
								entries={props.worktreesByProject[project.id] ?? []}
								branch={props.branchByProject?.[project.id]}
								removingWorktreePaths={props.removingWorktreePaths}
								excludedSessionIds={excludedSessionIds}
							/>
						) : (
							<SessionTree project={project} sessions={rootProjectSessions} agents={props.controller.catalog.agents} currentSessionId={props.currentSessionId} controller={props.controller} actions={props.actions} excludedSessionIds={excludedSessionIds} />
						)}
					</div>
				)}
			</div>
		);
	};

	const chatProjects = rootProjects.filter(isChatProject);
	const workspaceProjects = rootProjects.filter((project) => !isChatProject(project));
	// 任一工作区项目展开即视为“展开态”，供标题栏批量折叠按钮切换文案与 aria-expanded。
	// 基于完整 catalog（非搜索过滤后视图）计算，避免搜索时按钮状态与目录全局状态不一致。
	const anyWorkspaceExpanded = props.controller.catalog.projects.some((project) => !project.worktreeParentId && !isChatProject(project) && !props.controller.isProjectCollapsed(project.id));

	// 聊天/项目分段：chats 只显示内置 Chat 的会话；projects 显示所有工作区项目及其嵌套会话。
	// Tab 已承担「聊天/项目」文案，下面不再重复标题父块；两个区只保留各自必需的操作入口。
	const chatSection = chatProjects.map((project) => {
		const collapsed = props.controller.isProjectCollapsed(project.id);
		const sourceFilter = props.controller.sourceFilterFor(project.id);
		const sessions = props.controller.catalog.sessionsByProject[project.id] ?? [];
		// Chat 无独立的项目行，标题栏就是该项目的唯一身份入口，
		// 因此待确认徽章必须挂在这里，否则 Chat 项目内的 ask 提问在侧栏完全不可见。
		const pendingAskCount = countProjectPendingAsks(project.id, props.controller, sessionRuntimeUiById);
		return (
			<section key={project.id} className="mb-4" aria-label={t("app.chatProject")} role="treeitem" aria-expanded={!collapsed}>
				{/* 聊天标题栏：左侧「聊天」标题，右侧 = 「过滤历史记录」+「+ 新建会话」+ 折叠（高频操作外露）
            + 「⋯ 更多操作」（完整项目菜单，新建/定位/会话管理/目录设置）。
            新建与折叠都是最常用入口，直接外露；其余操作收进完整菜单。 */}
				<div
					className="flex items-center justify-between px-1 pb-1"
					// 右键与「⋯」同款完整项目菜单：让 Chat 项目行获得与工作区项目一致的操作入口
					onContextMenu={(event) => {
						event.preventDefault();
						void props.controller.openMenu({ kind: "project", projectId: project.id, x: event.clientX, y: event.clientY });
					}}
				>
					<span className="flex min-w-0 items-center gap-1">
						<span className="text-caption font-medium text-muted-foreground">{t("app.sidebarChats")}</span>
						<PendingAskBadge count={pendingAskCount} />
					</span>
					<div className="flex items-center gap-0.5">
						{/* 过滤历史记录：与工作区项目行 hover 按钮同款功能，聊天区标题栏常驻（用户反馈补齐） */}
						<button
							type="button"
							className={cn("grid size-6 place-items-center rounded-md hover:bg-muted", sourceFilter !== null ? "text-primary" : "text-muted-foreground hover:text-foreground")}
							title={t("menu.filterSessions")}
							aria-label={t("menu.filterSessions")}
							onClick={(event) => props.controller.openSourceFilter(project.id, event.clientX, event.clientY)}
						>
							<Filter size={14} />
						</button>
						<Button type="button" variant="ghost" size="icon-xs" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("app.newNormalSession")} title={t("app.newNormalSession")} onClick={() => void props.actions.sessions.createDraft(project.id)}>
							<Plus className="size-3.5" aria-hidden="true" />
						</Button>
						{/* Chat 无父项目行，折叠入口必须外露，否则展开后无法从标题栏恢复。 */}
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
							title={collapsed ? t("app.projectExpand") : t("app.projectCollapse")}
							aria-label={collapsed ? t("app.projectExpand") : t("app.projectCollapse")}
							aria-expanded={!collapsed}
							onClick={() => props.controller.toggleProject(project.id)}
						>
							<ChevronsDownUp size={14} aria-hidden="true" />
						</Button>
						{/* 三个点：与项目行同款完整菜单，不再单独维护精简版下拉；
                 Chat 项目无意义的操作（重命名/资源管理/工作区/导入/移除）
                 由 ProjectContextMenu 内 kind === 'chat' 分支统一过滤 */}
						<Button
							type="button"
							variant="ghost"
							size="icon-xs"
							className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
							aria-label={t("sidebar.moreActions")}
							title={t("sidebar.moreActions")}
							onClick={(event) => {
								event.stopPropagation();
								const rect = event.currentTarget.getBoundingClientRect();
								void props.controller.openMenu({ kind: "project", projectId: project.id, x: rect.right, y: rect.bottom });
							}}
						>
							<Ellipsis size={14} aria-hidden="true" />
						</Button>
					</div>
				</div>
				{!collapsed && (
					<div className="relative ml-3 space-y-0.5 pl-2">
						<SessionTree project={project} sessions={sessions} agents={props.controller.catalog.agents} currentSessionId={props.currentSessionId} controller={props.controller} actions={props.actions} excludedSessionIds={excludedSessionIds} />
					</div>
				)}
			</section>
		);
	});

	const namedSections = props.sections?.sections.map((section) => (
		<section
			key={section.id}
			data-section-id={section.id}
			aria-label={section.name}
			className={cn("mb-3 rounded-lg border-t border-border/40 pt-1", dropSectionId === section.id && "bg-muted ring-1 ring-primary/40")}
			onDragOver={(event) => acceptSectionDrop(event, section.id)}
			onDragLeave={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropSectionId(undefined);
			}}
			onDrop={(event) => dropIntoSection(event, section.id)}
		>
			<div className="group flex items-center gap-1 px-1">
				<Button
					variant="ghost"
					className="h-7 min-w-0 flex-1 justify-start gap-1 px-0 text-muted-foreground"
					aria-expanded={!collapsedSections.has(section.id)}
					onClick={() =>
						setCollapsedSections((previous) => {
							const next = new Set(previous);
							if (next.has(section.id)) next.delete(section.id);
							else next.add(section.id);
							return next;
						})
					}
				>
					<ChevronRight className={cn("size-3.5", !collapsedSections.has(section.id) && "rotate-90")} />
					<span className="truncate text-caption font-medium">{section.name}</span>
				</Button>
				<Button variant="ghost" size="icon-xs" aria-label={sectionCopy.rename} title={sectionCopy.rename} onClick={() => props.sections?.setEditing(section)}>
					<Ellipsis className="size-3.5" />
				</Button>
			</div>
			{!collapsedSections.has(section.id) && (
				<div className="ml-2">
					{workspaceProjects.filter((project) => !project.pinned && project.sectionId === section.id).map(renderProject)}
					{props.controller.catalog.projects.map((project) => {
						if (props.controller.search.trim() && (props.controller.searchScope === "project-name" || !projectIsInSearchScope(project, props.controller.searchScope ?? "all", props.controller.searchProjectId, props.controller.catalog.projects))) return null;
						const sessions = (props.controller.catalog.sessionsByProject[project.id] ?? []).filter((session) => sectionAssignments.get(session.id) === section.id && !pinnedSessionIds.has(session.id));
						return sessions.length ? <SessionTree key={project.id} project={project} sessions={sessions} agents={props.controller.catalog.agents} currentSessionId={props.currentSessionId} controller={props.controller} actions={props.actions} visibleChildCount={Number.MAX_SAFE_INTEGER} standalone /> : null;
					})}
				</div>
			)}
		</section>
	));

	const projectsSection = (
		<>
			{workspaceProjects.length > 0 && (
				<section aria-label={t("app.sidebarProjects")} role="tree" onDragOver={(event) => acceptSectionDrop(event, "ungrouped")} onDrop={(event) => dropIntoSection(event)}>
					{/* 分组标题栏：左侧「项目」标题，右侧 = 「+ 添加项目」+ 全部折叠/展开（高频操作外露）
            + 「⋯ 更多操作」。目录存在性重扫属于低频维护动作，收进菜单避免挤占窄侧栏。 */}
					<div className="flex items-center justify-between px-1 pb-1">
						<span className="text-caption font-medium text-muted-foreground">{t("app.sidebarProjects")}</span>
						<div className="flex items-center gap-0.5">
							<Button variant="ghost" size="icon-xs" aria-label={sectionCopy.create} title={sectionCopy.create} onClick={() => props.sections?.setEditing({ name: "" })}>
								<FolderPlus className="size-3.5" />
							</Button>
							{/* 添加项目是最常用入口，外露为显式「+」按钮 */}
							<Button type="button" variant="ghost" size="icon-xs" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("app.addProject")} title={t("app.addProject")} onClick={() => void props.actions.projects.add()}>
								<Plus className="size-3.5" aria-hidden="true" />
							</Button>
							{/* 全部折叠/展开：批量收起所有工作区项目，批量展开/折叠入口外露（与聊天折叠同策略） */}
							<Button
								type="button"
								variant="ghost"
								size="icon-xs"
								className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
								title={anyWorkspaceExpanded ? t("app.projectCollapseAll") : t("app.projectExpandAll")}
								aria-label={anyWorkspaceExpanded ? t("app.projectCollapseAll") : t("app.projectExpandAll")}
								onClick={() => props.controller.toggleCollapseAllProjects()}
							>
								<ChevronsDownUp size={14} aria-hidden="true" />
							</Button>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button type="button" variant="ghost" size="icon-xs" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("sidebar.moreActions")} title={t("sidebar.moreActions")}>
										<Ellipsis size={14} aria-hidden="true" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" sideOffset={4} className="min-w-36">
									<DropdownMenuItem onSelect={() => props.sections?.setEditing({ name: "" })}>
										<Plus className="size-3.5" />
										{sectionCopy.create}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => void props.actions.projects.refreshAll()}>
										<RefreshCw className="size-3.5" aria-hidden="true" />
										{t("app.projectRefreshAll")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
					</div>
					{workspaceProjects.filter((project) => !project.pinned && !props.sections?.sections.some((section) => section.id === project.sectionId)).map(renderProject)}
				</section>
			)}
			{/* Keep the project heading and its actions visible without a tutorial card. */}
			{workspaceProjects.length === 0 && (
				<section aria-label={t("app.sidebarProjects")} className="mt-1" onDragOver={(event) => acceptSectionDrop(event, "ungrouped")} onDrop={(event) => dropIntoSection(event)}>
					<div className="flex items-center justify-between px-1 pb-1">
						<span className="text-caption font-medium text-muted-foreground">{t("app.sidebarProjects")}</span>
						<div className="ml-auto flex items-center gap-0.5">
							<Button type="button" variant="ghost" size="icon-xs" aria-label={t("app.addProject")} title={t("app.addProject")} onClick={() => void props.actions.projects.add()}>
								<FolderPlus className="size-3.5" />
							</Button>
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button type="button" variant="ghost" size="icon-xs" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("sidebar.moreActions")} title={t("sidebar.moreActions")}>
										<Ellipsis size={14} aria-hidden="true" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end" sideOffset={4} className="min-w-36">
									<DropdownMenuItem onSelect={() => props.sections?.setEditing({ name: "" })}>
										<Plus className="size-3.5" />
										{sectionCopy.create}
									</DropdownMenuItem>
									<DropdownMenuItem onSelect={() => void props.actions.projects.refreshAll()}>
										<RefreshCw className="size-3.5" aria-hidden="true" />
										{t("app.projectRefreshAll")}
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						</div>
					</div>
				</section>
			)}
		</>
	);

	return (
		<>
			{pinnedProjects.length > 0 && <section className="mb-2 border-b border-border/40 pb-2" aria-label={t("sidebar.pinnedConversations")} data-testid="pinned-conversations">
				<div className="px-2 py-1 text-caption font-medium text-muted-foreground">{t("sidebar.pinnedConversations")}</div>
				{pinnedProjects.map(({ project, sessions }) => <SessionTree key={project.id} project={project} sessions={sessions} agents={props.controller.catalog.agents} currentSessionId={props.currentSessionId} controller={props.controller} actions={props.actions} visibleChildCount={Number.MAX_SAFE_INTEGER} standalone />)}
			</section>}
			{props.controller.navTab === "active" ? (
				<ActiveSessionsTree controller={props.controller} actions={props.actions} currentSessionId={props.currentSessionId} excludedSessionIds={pinnedSessionIds} />
			) : (
				<>
					{props.controller.navTab === "projects" && workspaceProjects.some((project) => project.pinned) && <section data-testid="pinned-projects" className="mb-2 border-b border-border/40 pb-2" aria-label={t("projectEditor.pinnedProjects")}><div className="px-1 py-1 text-caption font-medium text-muted-foreground">{t("projectEditor.pinnedProjects")}</div>{workspaceProjects.filter((project) => project.pinned).map(renderProject)}</section>}
					{props.sections && props.sections.sections.length === 0 && (
						<div className="flex items-center justify-between border-b border-dashed border-border/40 px-1 pb-1 text-caption text-muted-foreground">
							<span>{sectionCopy.sections}</span>
							<Button variant="ghost" size="icon-xs" title={sectionCopy.create} aria-label={sectionCopy.create} onClick={() => props.sections?.setEditing({ name: "" })}>
								<Plus className="size-3.5" />
							</Button>
						</div>
					)}
					{namedSections}
					{props.controller.navTab === "chats" ? chatSection : projectsSection}
				</>
			)}
		</>
	);
}
