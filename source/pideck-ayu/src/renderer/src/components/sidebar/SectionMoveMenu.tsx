import { Boxes, Check, Plus } from "lucide-react";
import type { ProjectSection } from "../../../../shared/types";
import { DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger } from "../ui-shadcn/dropdown-menu";
import { sidebarSectionCopy } from "./sidebarSectionCopy";

/** Shared project/chat submenu, including creation with the current item selected. */
export type SectionMoveMenuProps = { sections?: readonly ProjectSection[]; sectionId?: string; onMove?: (sectionId?: string) => void; onCreate?: () => void };
export function SectionMoveMenu(props: SectionMoveMenuProps) {
	if (!props.onMove) return null;
	const copy = sidebarSectionCopy();
	return (
		<DropdownMenuSub>
			<DropdownMenuSubTrigger>
				<Boxes className="size-3.5" />
				{copy.move}
			</DropdownMenuSubTrigger>
			<DropdownMenuSubContent>
				<DropdownMenuItem onSelect={() => props.onMove?.()}>
					{copy.ungrouped}
					{!props.sectionId && <Check className="ml-auto size-3.5" />}
				</DropdownMenuItem>
				{props.sections?.map((section) => (
					<DropdownMenuItem key={section.id} onSelect={() => props.onMove?.(section.id)}>
						{section.name}
						{props.sectionId === section.id && <Check className="ml-auto size-3.5" />}
					</DropdownMenuItem>
				))}
				{props.onCreate && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem onSelect={props.onCreate}>
							<Plus className="size-3.5" />
							{copy.create}
						</DropdownMenuItem>
					</>
				)}
			</DropdownMenuSubContent>
		</DropdownMenuSub>
	);
}
