import { useState, type ReactElement } from "react";
import { Check } from "lucide-react";
import type { AppSkinId, AppThemeMode } from "../../../../shared/types/settings";
import { t } from "../../i18n";
import { SKIN_PRESETS } from "../../themePresets";
import { Button } from "../ui-shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "../ui-shadcn/popover";

type ThemeQuickMenuProps = {
	children: ReactElement;
	settings?: { theme: AppThemeMode; themeSkin: AppSkinId };
	onToggleTheme?: () => void;
	onPickTheme?: (theme: AppThemeMode) => void;
	onPickSkin?: (skin: AppSkinId) => void;
};

/** The dock and appearance settings share the same persisted themes. */
export function ThemeQuickMenu(props: ThemeQuickMenuProps) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>{props.children}</PopoverTrigger>
			<PopoverContent side="top" align="end" className="w-72 max-h-[min(520px,80vh)] overflow-y-auto p-3" aria-label={t("themeQuick.title")}>
				<div className="mb-2 flex items-center justify-between gap-2">
					<span className="text-sm font-medium">{t("themeQuick.title")}</span>
					<Button
						size="sm"
						variant="ghost"
						onClick={() => {
							props.onToggleTheme?.();
							setOpen(false);
						}}
					>
						{t("themeQuick.toggle")}
					</Button>
				</div>
				<div className="grid grid-cols-3 gap-1" role="group" aria-label={t("settings.theme")}>
					{(["light", "dark", "system"] as const).map((mode) => (
						<Button
							key={mode}
							size="sm"
							variant={props.settings?.theme === mode ? "secondary" : "ghost"}
							aria-pressed={props.settings?.theme === mode}
							onClick={() => {
								props.onPickTheme?.(mode);
								setOpen(false);
							}}
						>
							{t(mode === "light" ? "settings.themeLight" : mode === "dark" ? "settings.themeDark" : "settings.themeSystem")}
						</Button>
					))}
				</div>
				<div className="my-2 border-t border-border" />
				<div className="grid grid-cols-2 gap-1" role="group" aria-label={t("settings.skin")}>
					{SKIN_PRESETS.map((preset) => (
						<Button
							key={preset.id}
							size="sm"
							variant={props.settings?.themeSkin === preset.id ? "secondary" : "ghost"}
							className="justify-start gap-2 px-2"
							title={t(preset.descKey)}
							aria-pressed={props.settings?.themeSkin === preset.id}
							onClick={() => {
								props.onPickSkin?.(preset.id);
								setOpen(false);
							}}
						>
							<span className="size-3 shrink-0 rounded-full border border-border" style={{ background: preset.preview }} aria-hidden="true" />
							<span className="truncate">{t(preset.labelKey)}</span>
							{props.settings?.themeSkin === preset.id && <Check className="ml-auto size-3 shrink-0" aria-hidden="true" />}
						</Button>
					))}
				</div>
			</PopoverContent>
		</Popover>
	);
}
