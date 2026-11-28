import { atom } from "jotai";
import { atomFamily } from "jotai/utils";

/** One panel owner per parent session: header and composer open the same child tabs. */
export const sessionSubagentPanelAtomFamily = atomFamily((_sessionId: string) => atom<{ open: boolean; selectedId?: string }>({ open: false }));

/** The view menu and compact header share one task summary popover. */
export const sessionTaskActivityOpenAtomFamily = atomFamily((_sessionId: string) => atom(false));

/** One workspace owner in the header; the composer opens the same view. */
export const sessionMoaWorkbenchOpenAtomFamily = atomFamily((_sessionId: string) => atom(false));
