import { useAtomValue } from "jotai";
import { useState } from "react";
import { sessionRuntimeBySessionIdAtomFamily } from "../../atoms";
import { useSessionMoa } from "../../hooks/useSessionMoa";
import { desktopApi } from "../../desktopApi";
import { moaCopy as c } from "../../i18n/moaCopy";
import { requireSessionCommand, sessionCommandFailureToast, toSessionRuntimeTarget } from "../../utils/sessionCommands";
import { Button } from "../ui-shadcn/button";

export function MoaRunControls({ sessionId }: { sessionId: string }) {
	const moa = useSessionMoa(sessionId);
	const runtime = useAtomValue(sessionRuntimeBySessionIdAtomFamily(sessionId));
	const [pending, setPending] = useState(false);
	const [error, setError] = useState<string>();
	const status = moa.snapshot?.status;
	const canPause = !moa.historical && ["starting", "running", "resuming"].includes(status ?? "");
	const canResume = !moa.historical && status === "paused";
	const canStop = canPause || canResume || (!moa.historical && status === "pausing");
	const control = async (action: "pause" | "resume" | "stop") => {
		const target = toSessionRuntimeTarget(sessionId, runtime);
		if (pending || !target) return;
		setPending(true);
		setError(undefined);
		try {
			requireSessionCommand(await desktopApi.sessions.moaControlRuntime(target, action));
		} catch (failure) {
			setError(sessionCommandFailureToast(failure));
		} finally {
			setPending(false);
		}
	};
	return (
		<div className="flex flex-wrap items-center gap-1">
			{canPause && (
				<Button variant="outline" size="sm" disabled={pending} onClick={() => void control("pause")}>
					{c("pause")}
				</Button>
			)}
			{canResume && (
				<Button variant="outline" size="sm" disabled={pending} onClick={() => void control("resume")}>
					{c("resume")}
				</Button>
			)}
			{canStop && (
				<Button variant="ghost" size="sm" disabled={pending} onClick={() => void control("stop")}>
					{c("stop")}
				</Button>
			)}
			{error && (
				<p role="alert" className="w-full text-xs text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}
