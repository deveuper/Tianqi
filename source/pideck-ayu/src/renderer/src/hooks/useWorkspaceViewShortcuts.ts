import { useEffect } from "react";
import { desktopApi } from "../desktopApi";

export function useWorkspaceViewShortcuts(actions: {
	toggleSidebar: () => void;
	toggleRightPanel: () => void;
	toggleTerminal: () => void;
	openTerminal: () => void;
}) {
	useEffect(() => desktopApi.app.onShortcutTriggered((id) => {
		if (id === "toggleSidebar" || id === "toggleRightPanel" || id === "toggleTerminal" || id === "openTerminal") actions[id]();
	}), [actions.toggleSidebar, actions.toggleRightPanel, actions.toggleTerminal, actions.openTerminal]);
}
