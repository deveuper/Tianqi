export type DesktopMcpStatus = {
	running: boolean;
	allowWrites: boolean;
	operationCount: number;
	connectionFile?: string;
	helperPath?: string;
};
