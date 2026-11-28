import { useEffect, useState } from "react";
import { t } from "../../i18n";
import type { useProjectSections } from "../../hooks/useProjectSections";
import { sidebarSectionCopy } from "./sidebarSectionCopy";
import { Button } from "../ui-shadcn/button";
import { Input } from "../ui-shadcn/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../ui-shadcn/dialog";

/** Create/rename a grouping label; project directories remain unchanged. */
export function ProjectSectionDialog({ state }: { state: ReturnType<typeof useProjectSections> }) {
	const [name, setName] = useState("");
	useEffect(() => {
		setName(state.editing?.name ?? "");
	}, [state.editing]);
	const copy = sidebarSectionCopy();
	return (
		<Dialog
			open={Boolean(state.editing)}
			onOpenChange={(open) => {
				if (!open && !state.saving) state.setEditing(undefined);
			}}
		>
			<DialogContent className="max-w-sm">
				<DialogHeader>
					<DialogTitle>{state.editing?.id ? copy.rename : copy.create}</DialogTitle>
				</DialogHeader>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						void state.save(name);
					}}
				>
					<Input aria-label={copy.name} value={name} autoFocus maxLength={120} onChange={(event) => setName(event.target.value)} />
					<DialogFooter className="mt-4">
						<Button type="button" variant="ghost" disabled={state.saving} onClick={() => state.setEditing(undefined)}>
							{t("common.cancel")}
						</Button>
						<Button type="submit" disabled={!name.trim() || state.saving}>
							{t("common.save")}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
