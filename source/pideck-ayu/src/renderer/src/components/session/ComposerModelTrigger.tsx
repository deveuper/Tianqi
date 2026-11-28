import type { Ref } from "react";
import { ChevronDown, Cpu } from "lucide-react";
import { t } from "../../i18n";
import { cn } from "../../lib/utils";
import type { composerDensity } from "../../utils/responsiveWorkbench";
import { Button } from "../ui-shadcn/button";

/** Keep a model affordance visible when surrounding composer controls compress. */
export function ComposerModelTrigger(props: {
	buttonRef?: Ref<HTMLButtonElement>;
	density: ReturnType<typeof composerDensity>;
	label: string;
	title: string;
	pendingLabel?: string;
	disabled?: boolean;
	onClick: () => void;
}) {
	const icons = props.density === "icons" || props.density === "overflow";
	const label = props.label.trim() || t("app.modelPickerTitle");
	return (
		<Button
			ref={props.buttonRef}
			data-testid="composer-model-trigger"
			variant="ghost"
			size="sm"
			className={cn("composer-bar-btn model-thinking h-7 shrink-0 gap-1 rounded-md px-1.5 text-caption font-medium", icons ? "min-w-11" : props.density === "normal" ? "max-w-[28ch]" : "max-w-[15ch]")}
			title={props.title || label}
			aria-label={t("app.modelPickerTitle")}
			disabled={props.disabled}
			onClick={props.onClick}
		>
			{icons ? <Cpu size={14} className="shrink-0" aria-hidden="true" /> : <span className="min-w-0 truncate">{label}{props.pendingLabel ? ` → ${props.pendingLabel}` : ""}</span>}
			<ChevronDown size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
		</Button>
	);
}
