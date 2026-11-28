/** Hidden automation is opt-in and only valid with the isolated E2E profile. */
export function isHeadlessE2E(env: Record<string, string | undefined>): boolean {
	return env.PIDECK_E2E === "1" && env.PIDECK_E2E_HEADLESS === "1" && Boolean(env.PIDECK_E2E_USER_DATA_DIR?.trim());
}

/** Test conversations must never publish notifications into the user's Windows session. */
export function allowDesktopNotifications(env: Record<string, string | undefined>): boolean {
	return env.PIDECK_E2E !== "1";
}

/** Windows can suspend animation frames for an unmapped window, even without throttling. */
export function keepHiddenWindowPainting(window: { isDestroyed(): boolean; webContents: { capturePage(rect: { x: number; y: number; width: number; height: number }, options: { stayHidden: boolean }): Promise<unknown> }; once(event: "closed", listener: () => void): unknown }): void {
	let capturing = false;
	const timer = setInterval(() => {
		if (capturing || window.isDestroyed()) return;
		capturing = true;
		void window.webContents
			.capturePage({ x: 0, y: 0, width: 1, height: 1 }, { stayHidden: true })
			.catch(() => {})
			.finally(() => {
				capturing = false;
			});
	}, 100);
	timer.unref();
	window.once("closed", () => clearInterval(timer));
}
