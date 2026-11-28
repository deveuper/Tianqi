import { atom } from "jotai";

/** Installed state is shared by the store, settings and every composer. */
export const extensionInventoryRevisionAtom = atom(0);

/** Automatic registry checks must yield before a user changes any installed package. */
export const extensionInventoryMutationCountAtom = atom(0);
