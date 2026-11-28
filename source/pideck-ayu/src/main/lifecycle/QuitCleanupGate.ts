/** Keep Electron alive until its asynchronous resource cleanup finishes; repeated quit requests share the same drain. */
export function createQuitCleanupGate(deps: { cleanup: () => Promise<void>; quit: () => void; report: (error: unknown) => void; timeoutMs?: number }) {
	let finished = false;
	let draining: Promise<void> | undefined;
	return (event: { preventDefault(): void }): void => {
		if (finished) return;
		event.preventDefault();
		if (draining) return;
		let timer: ReturnType<typeof setTimeout>;
		const deadline = new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Resource cleanup exceeded the shutdown deadline")), deps.timeoutMs ?? 15000);
		});
		draining = Promise.race([Promise.resolve().then(deps.cleanup), deadline])
			.catch(deps.report)
			.finally(() => {
				clearTimeout(timer);
				finished = true;
				deps.quit();
			});
	};
}
