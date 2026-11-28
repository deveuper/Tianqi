import { app, BrowserWindow, ipcMain, screen, shell, type BrowserWindowConstructorOptions } from "electron";
import { join } from "node:path";
import { ipcChannels } from "../../shared/ipc";
import type { SessionCatalog } from "./SessionCatalog";
import type { ProjectStore } from "../projects/ProjectStore";
import { isHeadlessE2E, keepHiddenWindowPainting } from "../testing/e2eWindowPolicy";
import { clampWindowMinimumToWorkArea, constrainWindowBoundsToWorkArea } from "../windowState";

const desktopWindows = new Set<BrowserWindow>();

/** Only desktop conversation windows receive runtime data (never pets or external pages). */
export function registerDesktopWindow(window: BrowserWindow) {
	desktopWindows.add(window);
	window.once("closed", () => desktopWindows.delete(window));
}

export function broadcastDesktopEvent(channel: string, payload: unknown) {
	forEachDesktopWindow((window) => window.webContents.send(channel, payload));
}

export function forEachDesktopWindow(callback: (window: BrowserWindow) => void) {
	for (const window of desktopWindows) {
		if (!window.isDestroyed() && !window.webContents.isDestroyed()) callback(window);
	}
}

/** A second renderer shares the same catalog/runtime; closing it does not stop the Agent. */
export function registerSessionWindowIpc(deps: { catalog: SessionCatalog; projects: ProjectStore; options: () => Promise<BrowserWindowConstructorOptions>; rendererPath: string; rendererUrl?: () => string | undefined; configureWindow: (window: BrowserWindow) => void }) {
	const headless = isHeadlessE2E(process.env);
	const bySession = new Map<string, BrowserWindow>();
	ipcMain.handle(ipcChannels.sessionsContextPaths, (_event, sessionId: unknown) => {
		if (typeof sessionId !== "string") throw new Error("INVALID_SESSION_ID");
		const record = deps.catalog.get(sessionId);
		const project = record && deps.projects.get(record.projectId);
		if (!record || !project) throw new Error("SESSION_NOT_FOUND");
		return { projectPath: project.path, sessionPath: record.filePath, logPath: join(app.getPath("userData"), "logs", "rpc") };
	});
	ipcMain.handle(ipcChannels.sessionsOpenWindow, async (_event, sessionId: unknown) => {
		if (typeof sessionId !== "string") throw new Error("INVALID_SESSION_ID");
		const record = deps.catalog.get(sessionId);
		if (!record || !deps.projects.get(record.projectId)) throw new Error("SESSION_NOT_FOUND");
		const existing = bySession.get(sessionId);
		if (existing && !existing.isDestroyed()) {
			if (!headless) { existing.show(); existing.focus(); }
			return;
		}
		const windowOptions = await deps.options();
		// Preload preparation may await disk work. Another request can open the same
		// catalog id meanwhile; reuse it rather than creating duplicate windows.
		const openedWhilePreparing = bySession.get(sessionId);
		if (openedWhilePreparing && !openedWhilePreparing.isDestroyed()) {
			if (!headless) { openedWhilePreparing.show(); openedWhilePreparing.focus(); }
			return;
		}
		const workArea = screen.getPrimaryDisplay().workArea;
		const window = new BrowserWindow({ ...windowOptions, ...constrainWindowBoundsToWorkArea({ width: 1100, height: 800 }, workArea), ...clampWindowMinimumToWorkArea(workArea, windowOptions), show: false, title: record.title });
		if (headless) keepHiddenWindowPainting(window);
		bySession.set(sessionId, window);
		registerDesktopWindow(window);
		deps.configureWindow(window);
		window.once("closed", () => bySession.delete(sessionId));
		window.webContents.setWindowOpenHandler(({ url }) => {
			if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
			return { action: "deny" };
		});
		const query = { sessionWindow: sessionId, projectId: record.projectId };
		const rendererUrl = deps.rendererUrl?.();
		try {
			if (rendererUrl) {
				const url = new URL(rendererUrl);
				for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
				await window.loadURL(url.toString());
			} else await window.loadFile(deps.rendererPath, { query });
			if (!headless && !window.isDestroyed()) window.show();
		} catch (error) {
			if (!window.isDestroyed()) window.destroy();
			throw error;
		}
	});
}
