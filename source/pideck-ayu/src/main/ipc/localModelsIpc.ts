import { dialog, ipcMain } from "electron";
import { readFile, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { ipcChannels } from "../../shared/ipc";
import type { LocalModelService } from "../localModels/LocalModelService";
import { absolutePath, profileId, text } from "../localModels/localModelValidation";
import { importBat } from "../localModels/localModelCommand";

export function registerLocalModelsIpc(service: LocalModelService): void {
	ipcMain.handle(ipcChannels.localModelsGetState, () => service.getState());
	ipcMain.handle(ipcChannels.localModelsSetEnabled, (_event, input: unknown) => { if (typeof input !== "boolean") throw new Error("无效启用状态"); return service.setEnabled(input); });
	ipcMain.handle(ipcChannels.localModelsSaveProfile, (_event, input: unknown) => service.saveProfile(input));
	ipcMain.handle(ipcChannels.localModelsRemoveProfile, (_event, input: unknown) => service.removeProfile(profileId(input)));
	ipcMain.handle(ipcChannels.localModelsDiscover, (_event, input: unknown) => service.discover(input === undefined ? undefined : absolutePath(input, "EXE 路径")));
	ipcMain.handle(ipcChannels.localModelsProbe, (_event, input: unknown, requestId: unknown) => service.probeRequest(absolutePath(input, "EXE 路径"), requestId === undefined ? "probe" : profileId(requestId)));
	ipcMain.handle(ipcChannels.localModelsStart, (_event, input: unknown) => service.start(profileId(input)));
	ipcMain.handle(ipcChannels.localModelsStop, (_event, input: unknown) => service.stop(profileId(input)));
	ipcMain.handle(ipcChannels.localModelsCancel, (_event, input: unknown) => service.cancel(profileId(input)));
	ipcMain.handle(ipcChannels.localModelsInspect, (_event, input: unknown) => service.inspect(profileId(input)));
	ipcMain.handle(ipcChannels.localModelsModelAction, (_event, id: unknown, model: unknown, action: unknown) => {
		if (action !== "load" && action !== "unload") throw new Error("无效模型操作");
		return service.modelAction(profileId(id), text(model, "模型名称", 512), action);
	});
	ipcMain.handle(ipcChannels.localModelsImportBat, (_event, input: unknown, directory: unknown) => {
		if (typeof input !== "string" || input.length > 128 * 1024) throw new Error("BAT 内容无效或过长");
		return importBat(input, absolutePath(directory, "BAT 目录"));
	});
	ipcMain.handle(ipcChannels.localModelsChooseFile, async (_event, kind: unknown) => {
		if (kind !== "executable" && kind !== "model" && kind !== "mmproj" && kind !== "bat") throw new Error("无效文件类型");
		const extension = kind === "executable" ? "exe" : kind === "bat" ? "bat" : "gguf";
		const result = await dialog.showOpenDialog({ properties: ["openFile"], filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
		return result.canceled ? null : result.filePaths[0] ?? null;
	});
	ipcMain.handle(ipcChannels.localModelsReadBat, async (_event, input: unknown) => {
		const path = absolutePath(input, "BAT 路径"); if (!/\.bat$/i.test(path)) throw new Error("请选择 BAT 文件");
		const info = await stat(path); if (!info.isFile() || info.size > 128 * 1024) throw new Error("BAT 文件过大或无效");
		return importBat(await readFile(path, "utf8"), dirname(path));
	});
	ipcMain.handle(ipcChannels.localModelsGetReleases, () => service.getReleases());
	ipcMain.handle(ipcChannels.localModelsInstallRuntime, (_event, tag: unknown, name: unknown) => service.installRuntime(text(tag, "版本", 100), text(name, "发行包", 200)));
	ipcMain.handle(ipcChannels.localModelsRollbackRuntime, () => service.rollbackRuntime());
}
