import { Check, ChevronDown } from "lucide-react";
import { t } from "../../i18n";
import { Button } from "../ui-shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "../ui-shadcn/dropdown-menu";
import type { SidebarSearchScope } from "./sidebarSearchScope";

export function SidebarSearchScopePicker(props: { value: SidebarSearchScope; currentProjectId?: string; onChange: (scope: SidebarSearchScope) => void; compact?: boolean }) {
	const options: { id: SidebarSearchScope; label: string }[] = [
		{ id: "all", label: t("sidebar.searchScopeAll") },
		{ id: "current-project", label: t("sidebar.searchScopeCurrent") },
		{ id: "project-name", label: t("sidebar.searchScopeProjectName") },
	];
	return (
		<DropdownMenu>
			<DropdownMenuTrigger asChild>
				<Button variant="ghost" size="sm" className="h-7 shrink-0 gap-1 px-1.5 text-xs text-muted-foreground" title={`${t("sidebar.searchScope")} · ${options.find((option) => option.id === props.value)?.label}`} aria-label={t("sidebar.searchScope")}>
					{!props.compact && <span className="max-w-28 truncate">{options.find((option) => option.id === props.value)?.label}</span>}
					<ChevronDown className="size-3.5" />
				</Button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				{options.map((option) => (
					<DropdownMenuItem key={option.id} disabled={option.id === "current-project" && !props.currentProjectId} onSelect={() => props.onChange(option.id)}>
						<Check className={props.value === option.id ? "size-3.5" : "size-3.5 opacity-0"} />
						{option.label}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
