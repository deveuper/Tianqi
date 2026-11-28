import { LoaderCircle, Square, X } from "lucide-react";
import { workspaceIcons } from "../app/workspaceIcons";
import type { VoiceTranscriptionState } from "../../hooks/useVoiceTranscription";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui-shadcn/tooltip";

const { Microphone: Mic } = workspaceIcons;

export function VoiceTranscriptionControls(props: { state: VoiceTranscriptionState; disabled?: boolean; onStart: () => void; onStop: () => void; onCancel: () => void }) {
	return (
		<div className="flex h-7 shrink-0 items-center justify-end gap-1" aria-live="polite">
			{props.state === "idle" ? (
				<VoiceButton label={t("voice.start")} disabled={props.disabled} onClick={props.onStart}>
					<Mic className="size-3.5" aria-hidden="true" />
				</VoiceButton>
			) : props.state === "recording" ? (
				<>
					<VoiceButton label={t("voice.stopAndTranscribe")} onClick={props.onStop} tone="recording">
						<Square className="size-3" fill="currentColor" aria-hidden="true" />
					</VoiceButton>
					<VoiceButton label={t("voice.cancel")} onClick={props.onCancel}>
						<X className="size-3.5" aria-hidden="true" />
					</VoiceButton>
				</>
			) : (
				<>
					<VoiceButton label={t(props.state === "requesting" ? "voice.requesting" : "voice.transcribing")} disabled>
						<LoaderCircle className="size-3.5 animate-pideck-spin" aria-hidden="true" />
					</VoiceButton>
					<VoiceButton label={t("voice.cancel")} onClick={props.onCancel}>
						<X className="size-3.5" aria-hidden="true" />
					</VoiceButton>
				</>
			)}
			<span className="sr-only">{props.state === "recording" ? t("voice.recording") : props.state === "requesting" ? t("voice.requesting") : props.state === "transcribing" ? t("voice.transcribing") : ""}</span>
		</div>
	);
}

/** Empty-session affordance: opens the existing voice setup instead of implying voice is ready. */
export function VoiceTranscriptionSetupGuide(props: { onConfigure: () => void }) {
	const label = t("voice.error.notConfigured");
	return (
		<div className="flex h-7 shrink-0 items-center justify-end" aria-live="polite">
			<VoiceButton label={label} onClick={props.onConfigure}>
				<Mic className="size-3.5" aria-hidden="true" />
			</VoiceButton>
		</div>
	);
}

/** Full composer row while recording: each bar is an actual microphone RMS sample. */
export function VoiceRecordingStrip(props: { state: VoiceTranscriptionState; waveform: readonly number[]; onStop: () => void; onCancel: () => void }) {
	const label = t(props.state === "recording" ? "voice.recording" : props.state === "requesting" ? "voice.requesting" : "voice.transcribing");
	const levels = [...Array.from({ length: Math.max(0, 72 - props.waveform.length) }, () => 0), ...props.waveform].slice(-72);
	return (
		<div className="flex h-10 w-full min-w-0 items-center gap-2 px-1" aria-live="polite">
			<VoiceButton label={t("voice.cancel")} onClick={props.onCancel}>
				<X className="size-3.5" aria-hidden="true" />
			</VoiceButton>
			{props.state === "recording" ? (
				<svg className="h-7 min-w-0 flex-1 text-muted-foreground" viewBox="0 0 432 28" preserveAspectRatio="none" role="img" aria-label={label}>
					{levels.map((level, index) => {
						const height = Math.max(2, level * 26);
						return <rect key={index} x={index * 6 + 1} y={(28 - height) / 2} width={3} height={height} rx={1.5} fill="currentColor" />;
					})}
				</svg>
			) : (
				<span className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
					<LoaderCircle className="size-3.5 shrink-0 animate-pideck-spin" aria-hidden="true" />
					<span className="truncate">{label}</span>
				</span>
			)}
			<VoiceButton label={t("voice.stopAndTranscribe")} disabled={props.state !== "recording"} onClick={props.onStop}>
				<Square className="size-3" fill="currentColor" aria-hidden="true" />
			</VoiceButton>
		</div>
	);
}

function VoiceButton(props: { label: string; disabled?: boolean; tone?: "recording"; onClick?: () => void; children: React.ReactNode }) {
	return (
		<Tooltip>
			<TooltipTrigger asChild>
				<Button type="button" variant="ghost" size="icon-sm" className={props.tone === "recording" ? "size-7 text-destructive hover:bg-destructive/10 hover:text-destructive" : "size-7 text-muted-foreground hover:text-foreground"} disabled={props.disabled} aria-label={props.label} onClick={props.onClick}>
					{props.children}
				</Button>
			</TooltipTrigger>
			<TooltipContent>{props.label}</TooltipContent>
		</Tooltip>
	);
}
