import { MarkdownStream } from "./MarkdownStream";
import { useId, useState } from "react";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";

export const SETTLED_ANSWER_PREVIEW_CHARS = 30_000;

export function SettledAnswerMarkdown(props: { text: string; isStreaming?: boolean; onOpenExternal: (url: string) => void; onOpenFile?: (path: string, line?: number) => void }) {
	const bodyId = useId();
	const [expandedAnswer, setExpandedAnswer] = useState<{ text: string; expanded: boolean }>();
	const longAnswer = !props.isStreaming && props.text.length > SETTLED_ANSWER_PREVIEW_CHARS;
	const expanded = expandedAnswer?.text === props.text && expandedAnswer.expanded;
	if (!longAnswer) return <MarkdownStream {...props} />;
	// Preview only affects rendering. The message, clipboard, editor and Pi context keep the full text.
	let end = SETTLED_ANSWER_PREVIEW_CHARS;
	if (/[\uD800-\uDBFF]/.test(props.text[end - 1]) && /[\uDC00-\uDFFF]/.test(props.text[end])) end--;
	return (
		<div data-answer-preview={expanded ? "expanded" : "collapsed"}>
			<div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
				<span>{t("app.longAnswerPreview")}</span>
				<Button type="button" variant="outline" size="sm" className="h-7 text-xs" aria-expanded={Boolean(expanded)} aria-controls={bodyId} onClick={() => setExpandedAnswer({ text: props.text, expanded: !expanded })}>
					{t(expanded ? "app.longAnswerCollapse" : "app.longAnswerExpand")}
				</Button>
			</div>
			<div id={bodyId}>
				<MarkdownStream {...props} text={expanded ? props.text : props.text.slice(0, end)} />
			</div>
		</div>
	);
}
