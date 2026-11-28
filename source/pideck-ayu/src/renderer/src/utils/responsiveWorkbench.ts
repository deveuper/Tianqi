/** Temporary size constraints never overwrite the user's saved panel preferences. */
export function responsiveWorkbench(width: number, sidebarCollapsed: boolean, drawerCollapsed: boolean) {
	return { sidebarCollapsed: sidebarCollapsed || width < 760, drawerCollapsed: drawerCollapsed || width < 1100 };
}

/** Composer controls progressively compact; stop/send always stay outside the overflow. */
export function composerDensity(width: number): "normal" | "compact" | "icons" | "overflow" {
	return width >= 860 ? "normal" : width >= 640 ? "compact" : width >= 470 ? "icons" : "overflow";
}
