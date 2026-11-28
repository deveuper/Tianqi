import { useRef, type ReactNode } from "react";
import { useAtomValue } from "jotai";
import { useSessionPaneServices } from "./SessionPaneServices";
import { ComposerArea } from "./ComposerArea";
import { QueuedPromptPanel } from "./ComposerPanels";
import { SessionFilesStrip } from "./SessionFilesStrip";
import { SessionSubagentsStrip } from "./SessionSubagentsStrip";
import { SessionTodoStrip } from "./SessionTodoStrip";
import { sessionRecordByIdAtomFamily } from "../../atoms/session-selectors";
import { usePaneGitInfo } from "../../hooks/usePaneGitInfo";
import { t } from "../../i18n";
import { DeveAgentMark } from "../app/DeveAgentMark";
import { WorkspaceIllustration } from "./WorkspaceIllustration";

/**
 * 新会话起始页：匿名/新会话还没有消息时，
 * 页面底部直接挂完整的 ComposerArea——模型/思考级别/模式/发送/附件/
 * 安全级别等一切能力都是现成的（services 经 context 注入，零透传），
 * 不再为起始页维护第二套输入框实现。
 *
 * 底部 composer 面板在无消息时不渲染（SessionView 按 messages.length 判断），
 * 避免同屏出现两个输入框；发送后消息出现，起始页自动退出。
 */

export function SessionStartSurface(props: {
	sessionId: string;
	creatingSession?: boolean;
	/** 可选项目切换器：引导页（无会话空态）传入，标明并可切换下一次发送将会话创建到哪个项目 */
	projectSwitcher?: ReactNode;
	/** 引导页虚拟会话没有 SessionRecord，用选中项目兑底加载 @ 引用文件树。 */
	bootstrapProjectId?: string;
}) {
	const services = useSessionPaneServices();
	// 起始页展示的分支属于“下一个会话将落地”的项目：引导页（虚拟会话）用选中项目，
	// 真实匿名会话用其 record 自身项目。分屏下两个 worktree 各开空会话时，
	// 各自起始页显示各自 worktree 的分支，不跟随 App 聚焦项目（栏级 usePaneGitInfo）。
	const sessionRecord = useAtomValue(sessionRecordByIdAtomFamily(props.sessionId));
	const startProjectId = props.bootstrapProjectId ?? sessionRecord?.projectId;
	const { gitInfo } = usePaneGitInfo(startProjectId);
	const queuedTrackRef = useRef<HTMLElement | null>(null);
	const activeQueuedPrompts = services.queuedPromptsBySession[props.sessionId] ?? [];

	return (
		<div className="session-start-surface flex min-h-full w-full flex-col items-center bg-transparent px-0 pb-6 pt-4">
			<div className="workspace-welcome">
				<div className="workspace-welcome-layout">
					<div className="workspace-welcome-copy">
						<DeveAgentMark size={42} />
						<h1>{t("app.welcomeHeading")}</h1>
						{props.projectSwitcher}
					</div>
					<WorkspaceIllustration />
				</div>
			</div>
			{/* 单一 composer 固定在会话区底部；保留 PiDeck 原有模型、权限、模式、语音与发送功能。 */}
			{/* ComposerArea already applies the shared chat width. A second cap makes the empty state narrower than the conversation. */}
			<div className="w-full shrink-0">
				<ComposerArea
					sessionId={props.sessionId}
					creatingSession={props.creatingSession}
					gitInfo={gitInfo}
					enqueue={services.enqueueSessionPrompt}
					ensureSessionId={services.ensureSessionId}
					bootstrapProjectId={props.bootstrapProjectId}
					showSetupGuidance
					widgets={
						<>
							<SessionTodoStrip sessionId={props.sessionId} />
							<SessionFilesStrip sessionId={props.sessionId} />
							<SessionSubagentsStrip sessionId={props.sessionId} />
						</>
					}
					queuePanel={<QueuedPromptPanel trackRef={queuedTrackRef} sessionId={props.sessionId} prompts={activeQueuedPrompts} visiblePrompts={activeQueuedPrompts} onRetract={services.queueRetract} onDiscard={services.queueDiscard} onChangeBehavior={services.queueChangeBehavior} onMove={services.queueMove} />}
				/>
			</div>
		</div>
	);
}
