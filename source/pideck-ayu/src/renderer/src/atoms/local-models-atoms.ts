import { atom } from "jotai";
import type { LocalBatImport, LocalModelsState, LocalRuntimeCapabilities, LocalRuntimeInspection, LocalRuntimeInstallation, LocalRuntimeRelease } from "../../../shared/types/localModels";

export type LocalModelsOperation = { label: string; cancelId?: string };

export const localModelsStateAtom = atom<LocalModelsState | null>(null);
export const localModelsLoadingAtom = atom(false);
export const localModelsErrorAtom = atom<string | null>(null);
export const localModelsNoticeAtom = atom<string | null>(null);
export const localModelsOperationAtom = atom<LocalModelsOperation | null>(null);
export const localModelsInstallationsAtom = atom<LocalRuntimeInstallation[]>([]);
export const localModelsCapabilitiesAtom = atom<Record<string, LocalRuntimeCapabilities>>({});
export const localModelsInspectionsAtom = atom<Record<string, LocalRuntimeInspection>>({});
export const localModelsBatImportAtom = atom<LocalBatImport | null>(null);
export const localModelsReleasesAtom = atom<LocalRuntimeRelease[]>([]);
