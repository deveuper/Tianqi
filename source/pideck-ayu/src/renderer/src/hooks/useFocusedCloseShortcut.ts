import { useEffect, useEffectEvent } from "react";
import { desktopApi } from "../desktopApi";
import { createCloseShortcutGate, localCloseActions, resolveCloseScope } from "../utils/closeShortcut";
import { showNotice } from "../utils/notice";
import { t } from "../i18n";

const CLOSE_SCOPE = "[data-close-scope]";
const CONFIRMATION = '[role="alertdialog"][data-state="open"]';
const RADIX_LAYER = '[data-state="open"]:is([role="dialog"], [role="menu"], [role="listbox"])';
const CLOSE_BLOCKED = `${CONFIRMATION}, [data-shortcut-recording]`;

function closeControl(scope: Element) {
	const controls = scope.querySelectorAll<HTMLButtonElement>("button[data-close-action]");
	return Array.from(controls).find((button) => button.closest(CLOSE_SCOPE) === scope);
}

export function useFocusedCloseShortcut(actions: {
	closeSession: (id: string) => void;
	closeEditorTab: (id: string) => void;
	closeDrawer: () => void;
}) {
	const closeFocused = useEffectEvent((target: Element | null) => {
		if (document.querySelector(CLOSE_BLOCKED)) return;
		const active = document.activeElement;
		const scope = resolveCloseScope(active, target, document.body);
		const activeLayer = (active === document.body ? target : active)?.closest(RADIX_LAYER);
		// A focused surface can be inside a fullscreen dialog. Its own action takes precedence.
		if ((activeLayer && !activeLayer.contains(scope)) || (!activeLayer && document.querySelector(RADIX_LAYER))) {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
			return;
		}
		if (scope?.dataset.closeScope === "session" && scope.dataset.closeId) {
			actions.closeSession(scope.dataset.closeId);
		} else if (scope?.dataset.closeScope === "editor-tab" && scope.dataset.closeId) {
			const openEditor = Array.from(document.querySelectorAll<HTMLElement>('[data-close-scope="editor"]')).find((editor) => editor.dataset.closeId === scope.dataset.closeId);
			if (openEditor) closeControl(openEditor)?.click();
			else actions.closeEditorTab(scope.dataset.closeId);
		} else if (scope?.dataset.closeScope === "drawer") {
			actions.closeDrawer();
		} else if (scope?.dataset.closeScope === "local" || scope?.dataset.closeScope === "local-tab") {
			const owner = scope.closest('[data-close-scope="local"]');
			if (owner) localCloseActions.get(owner)?.(scope.dataset.closeId);
		} else if (scope) {
			closeControl(scope)?.click();
		} else {
			void desktopApi.app.minimizeWindow().catch(() => showNotice(t("tabs.minimizeFailed"), 3000, "error"));
		}
		if (scope) {
			const scopeType = scope.dataset.closeScope;
			requestAnimationFrame(() => {
				if ((scope.isConnected && scope.dataset.closeScope === scopeType) || document.querySelector(CONFIRMATION)) return;
				if (document.activeElement !== document.body && !scope.contains(document.activeElement)) return;
				const selected = Array.from(document.querySelectorAll<HTMLElement>('[data-close-scope][role="tab"][aria-selected="true"]')).find((tab) => tab.getClientRects().length > 0);
				(selected ?? document.querySelector<HTMLElement>("[data-close-focus-fallback]"))?.focus({ preventScroll: true });
			});
		}
	});

	useEffect(() => {
		const accept = createCloseShortcutGate();
		let pointed: Element | null = null;
		const rememberPointer = (event: PointerEvent) => {
			pointed = event.target instanceof Element ? event.target : null;
		};
		const clearPointer = () => {
			pointed = null;
		};
		document.addEventListener("pointerdown", rememberPointer, true);
		document.addEventListener("focusin", clearPointer, true);
		const unsubscribe = desktopApi.app.onShortcutTriggered((id) => {
			if (id === "closeFocusedItem" && accept(performance.now())) closeFocused(pointed);
		});
		return () => {
			unsubscribe();
			document.removeEventListener("pointerdown", rememberPointer, true);
			document.removeEventListener("focusin", clearPointer, true);
		};
	}, []);
}
