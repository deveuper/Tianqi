const { copyFile, rename, rm } = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");

const executeFile = promisify(execFile);

/** Edit a same-directory staged copy so a failed resource editor cannot damage the packaged executable. */
async function editExecutableTransactionally(executablePath, editorPath, editorArgs, runEditor = executeFile) {
	const extension = path.extname(executablePath);
	const baseName = path.basename(executablePath, extension);
	const stagedPath = path.join(path.dirname(executablePath), `.${baseName}.rcedit-${process.pid}-${randomUUID()}${extension}`);
	try {
		await copyFile(executablePath, stagedPath);
		await runEditor(editorPath, [stagedPath, ...editorArgs], { windowsHide: true });
		await rename(stagedPath, executablePath);
	} catch (error) {
		await rm(stagedPath, { force: true }).catch(() => undefined);
		throw error;
	}
}

module.exports = { editExecutableTransactionally };
