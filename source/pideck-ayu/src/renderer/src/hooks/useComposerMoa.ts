import { atom, useAtomValue, useStore } from "jotai";
import { useEffect, useRef, useState } from "react";
import type { MoaPreferences } from "../../../shared/types/moa";
import { moaRunCommand } from "../../../shared/moaTemplates";
import { desktopApi } from "../desktopApi";
import type { UseSessionSendOptions } from "./useSessionSend";

type Preparation = { preferences: MoaPreferences; implement: boolean; enabled: boolean };
export const composerMoaBySessionAtom = atom<Record<string, Preparation>>({});

export function useComposerMoa(sessionId: string) {
	const store = useStore();
	const preparations = useAtomValue(composerMoaBySessionAtom);
	const preparation = preparations[sessionId];
	const [objective, setObjective] = useState<string>();
	const pending = useRef<{ message: string; preparation: Preparation; resolve: (result: Awaited<ReturnType<NonNullable<UseSessionSendOptions["confirmMessage"]>>>) => void } | undefined>(undefined);
	useEffect(() => {
		setObjective(undefined);
		return () => {
			pending.current?.resolve(null);
			pending.current = undefined;
		};
	}, [sessionId]);

	const prepare = (preferences: MoaPreferences, implement: boolean) => store.set(composerMoaBySessionAtom, (current) => ({ ...current, [sessionId]: { preferences, implement, enabled: true } }));
	const setEnabled = (enabled: boolean) => store.set(composerMoaBySessionAtom, (current) => (current[sessionId] ? { ...current, [sessionId]: { ...current[sessionId], enabled } } : current));
	const confirmMessage: NonNullable<UseSessionSendOptions["confirmMessage"]> = async (message) => {
		const selected = store.get(composerMoaBySessionAtom)[sessionId];
		if (!selected?.enabled || /^\s*\//.test(message)) return { message };
		// Validate before opening the dialog; an empty/start-only objective never starts roles.
		moaRunCommand(selected.preferences, message, selected.implement);
		return new Promise((resolve) => {
			pending.current = { message, preparation: selected, resolve };
			setObjective(message);
		});
	};
	const choose = (useMoa: boolean, authorizeModels = false) => {
		const ticket = pending.current;
		if (!ticket) return;
		pending.current = undefined;
		setObjective(undefined);
		const selected = ticket.preparation;
		const models = [...new Set([...selected.preferences.proposals, selected.preferences.reviewer, selected.preferences.final, ...(selected.implement && selected.preferences.executor ? [selected.preferences.executor] : [])].map((role) => role.model))];
		ticket.resolve({
			message: useMoa ? moaRunCommand(selected.preferences, ticket.message, selected.implement) : ticket.message,
			onSessionReady: async (targetSessionId) => {
				if (useMoa && authorizeModels) await desktopApi.moa.authorizeModels({ models, consent: true }, { sessionId: targetSessionId });
				if (targetSessionId !== sessionId)
					store.set(composerMoaBySessionAtom, (current) => {
						const next = { ...current, [targetSessionId]: current[sessionId] ?? selected };
						delete next[sessionId];
						return next;
					});
			},
		});
	};
	return { preparation, objective, prepare, setEnabled, confirmMessage, choose };
}
