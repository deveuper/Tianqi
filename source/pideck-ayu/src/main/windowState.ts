import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * 主窗口几何记忆（startupWindowMode="last" 的存储层）。
 * 关闭窗口/退出应用时保存 normal bounds（最大化/全屏时取 getNormalBounds）及是否最大化，
 * 下次启动按记录的位置与尺寸打开；文件放在 userData/last-window-bounds.json，
 * 与用户设置（settings.json）分离——这是运行时状态而非用户显式配置。
 *
 * x/y/maximized 为可选：早期版本只存宽高，旧文件读出来没有位置时回退到主显示器居中，
 * 不要求用户清理记录。
 */

export type LastWindowBounds = {
	width: number;
	height: number;
	x?: number;
	y?: number;
	maximized?: boolean;
};

/** 正常显示器的最小产品尺寸；小显示器按其可用区收缩下限。 */
export const MIN_WINDOW_WIDTH = 420;
export const MIN_WINDOW_HEIGHT = 640;

/**
 * 普通还原窗口相对显示器 workArea 的安全内边距（DIP）。
 * Windows 原生 resize frame 可能在 Electron bounds 外扩，整 workArea 尺寸会因此越界。
 */
export const WINDOW_WORK_AREA_INSET = 16;

export type WindowWorkArea = {
	x: number;
	y: number;
	width: number;
	height: number;
};

export type WindowStartupBounds = WindowWorkArea;

function normalizeRequestedDimension(value: number, minimum: number): number {
	if (!Number.isFinite(value)) return minimum;
	return Math.max(minimum, Math.round(value));
}

function normalizeWorkAreaDimension(value: number): number | null {
	if (!Number.isFinite(value) || value <= 0) return null;
	const dimension = Math.floor(value);
	return dimension > 0 ? dimension : null;
}

/** Electron 的最小尺寸也必须适配显示器，否则 setBounds 的安全几何会再次被撑大。 */
export function clampWindowMinimumToWorkArea(workArea: WindowWorkArea, minimum: { minWidth?: number; minHeight?: number } = {}) {
	const minWidth = normalizeRequestedDimension(minimum.minWidth ?? MIN_WINDOW_WIDTH, 1);
	const minHeight = normalizeRequestedDimension(minimum.minHeight ?? MIN_WINDOW_HEIGHT, 1);
	return {
		minWidth: Math.min(minWidth, normalizeWorkAreaDimension(workArea.width) ?? minWidth),
		minHeight: Math.min(minHeight, normalizeWorkAreaDimension(workArea.height) ?? minHeight),
	};
}

/**
 * 将启动几何收敛到目标显示器的 workArea。
 *
 * 尺寸先按 workArea 减安全内边距裁到可容纳；某一维小于默认最小尺寸时，以可用区为下限，
 * 让标题栏和发送按钮保持可达。正常显示器仍使用原最小尺寸和内边距。
 *
 * 位置：记录带 x/y 时钳制到 workArea 内（显示器拔掉/分辨率变化后窗口不会落到看不见的地方，
 * 但仍尽量贴近用户上次放的位置）；没有 x/y（旧记录或预设模式）时在 workArea 内居中，
 * 由调用方用主显示器作为确定的目标显示器。
 */
export function constrainWindowBoundsToWorkArea(bounds: LastWindowBounds, workArea: WindowWorkArea): WindowStartupBounds {
	const requestedWidth = normalizeRequestedDimension(bounds.width, MIN_WINDOW_WIDTH);
	const requestedHeight = normalizeRequestedDimension(bounds.height, MIN_WINDOW_HEIGHT);
	const areaX = Number.isFinite(workArea.x) ? Math.round(workArea.x) : 0;
	const areaY = Number.isFinite(workArea.y) ? Math.round(workArea.y) : 0;
	const areaWidth = normalizeWorkAreaDimension(workArea.width);
	const areaHeight = normalizeWorkAreaDimension(workArea.height);

	if (areaWidth === null || areaHeight === null) {
		return { x: 0, y: 0, width: requestedWidth, height: requestedHeight };
	}

	const availableWidth = areaWidth - WINDOW_WORK_AREA_INSET * 2;
	const availableHeight = areaHeight - WINDOW_WORK_AREA_INSET * 2;
	const { minWidth, minHeight } = clampWindowMinimumToWorkArea(workArea);
	const width = availableWidth >= minWidth ? Math.min(requestedWidth, availableWidth) : minWidth;
	const height = availableHeight >= minHeight ? Math.min(requestedHeight, availableHeight) : minHeight;

	return {
		x: resolveAxisPosition(bounds.x, width, areaX, areaWidth),
		y: resolveAxisPosition(bounds.y, height, areaY, areaHeight),
		width,
		height,
	};
}

/**
 * 单轴定位：有记录位置则钳制到 [areaStart+inset, areaEnd-inset-size]；窗口比可用区还大
 * （最小尺寸兜底触发）时只能贴左/上边。无记录则居中。
 */
function resolveAxisPosition(recorded: number | undefined, size: number, areaStart: number, areaSize: number): number {
	if (typeof recorded !== "number" || !Number.isFinite(recorded)) {
		return areaStart + Math.round((areaSize - size) / 2);
	}
	const minimum = areaStart + WINDOW_WORK_AREA_INSET;
	const maximum = areaStart + areaSize - WINDOW_WORK_AREA_INSET - size;
	if (maximum < minimum) return areaStart;
	return Math.min(Math.max(Math.round(recorded), minimum), maximum);
}

/**
 * 读取上次窗口几何；文件缺失/损坏/非正尺寸时返回 null。有效小屏记录保留，由建窗时适配显示器。
 * x/y 缺失或非有限数时整体丢弃位置（不允许只有一个轴），maximized 非 true 一律按 false。
 */
export function readLastWindowBounds(dir: string): LastWindowBounds | null {
	try {
		const raw = readFileSync(join(dir, "last-window-bounds.json"), "utf8");
		const data = JSON.parse(raw) as Partial<LastWindowBounds>;
		if (typeof data.width === "number" && typeof data.height === "number" && Number.isFinite(data.width) && Number.isFinite(data.height) && Math.round(data.width) > 0 && Math.round(data.height) > 0) {
			return {
				width: Math.round(data.width),
				height: Math.round(data.height),
				...readPosition(data.x, data.y),
				...(data.maximized === true ? { maximized: true } : {}),
			};
		}
	} catch {
		// 文件不存在或 JSON 损坏：按无记录处理
	}
	return null;
}

/** 保存上次窗口几何（坐标与宽高取整，防抖由调用方控制） */
export function saveLastWindowBounds(dir: string, bounds: LastWindowBounds): void {
	try {
		mkdirSync(dir, { recursive: true });
		const payload: LastWindowBounds = {
			width: Math.round(bounds.width),
			height: Math.round(bounds.height),
			...readPosition(bounds.x, bounds.y),
			...(bounds.maximized === true ? { maximized: true } : {}),
		};
		writeFileSync(join(dir, "last-window-bounds.json"), JSON.stringify(payload), "utf8");
	} catch {
		// 磁盘/权限失败静默：窗口记忆是可选的体验增强，不影响主流程
	}
}

/** 两轴都是有限数才算有位置记录；只有一轴时丢弃，避免半截坐标把窗口摆到奇怪的地方。 */
function readPosition(x: unknown, y: unknown): { x: number; y: number } | Record<string, never> {
	if (typeof x === "number" && typeof y === "number" && Number.isFinite(x) && Number.isFinite(y)) {
		return { x: Math.round(x), y: Math.round(y) };
	}
	return {};
}
