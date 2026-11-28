import { useEffect, useRef, useState } from "react";
import { useAtom } from "jotai";
import { settingsFocusAtom, type SettingsTabId } from "../../../atoms";

/** 高亮 class（样式见 styles/surfaces.css）：跳转后短暂描边，指明落点。 */
const ANCHOR_FLASH_CLASS = "settings-anchor-flash";
const ANCHOR_FLASH_MS = 1600;

/**
 * 给跳转落点加一次短暂高亮。
 *
 * 先摘 class 再强制 reflow：同一个锚点连续被跳转两次时（例如反复从命令面板选同一项），
 * 浏览器不会重放同名动画，看起来像「第二次没反应」。
 */
function flashAnchor(el: HTMLElement): void {
	el.classList.remove(ANCHOR_FLASH_CLASS);
	// 读一次布局属性触发样式重算，使下一帧新加的 class 能重新起动画
	void el.offsetWidth;
	el.classList.add(ANCHOR_FLASH_CLASS);
	window.setTimeout(() => el.classList.remove(ANCHOR_FLASH_CLASS), ANCHOR_FLASH_MS);
}

/**
 * 消费一次性设置焦点：切到目标 tab，等 lazy tab 挂上后再滚到分区。
 * Git「去设置」等深链依赖这条路径；消费后必须清空 atom，否则下次侧栏打开仍会抢走 tab。
 *
 * `section` 现在是开放锚点 slug（`settings-section-<slug>`）：既覆盖 tab 内的分区
 * （如 git / dsh-runner-node），也覆盖**单个设置项**（命令面板 Ctrl+P 搜到某一行就跳过去，
 * 见 utils/settingsFieldAnchors.ts）。落点会闪一下描边，长 tab 里才看得出落在哪。
 */
export function useSettingsFocus(activeTab: SettingsTabId, setActiveTab: (tab: SettingsTabId) => void, persistTab: (tab: SettingsTabId) => void, requestNavigation?: (navigate: () => void) => void): void {
	const [focusTarget, setFocusTarget] = useAtom(settingsFocusAtom);
	const requestRef = useRef(requestNavigation);
	requestRef.current = requestNavigation;
	const [anchor, setAnchor] = useState<{ tab: SettingsTabId; section?: string } | null>(null);

	useEffect(() => {
		if (!focusTarget) return;
		// Consume once before opening a guard. Cancelling must not replay the same deep link.
		setFocusTarget(null);
		// Config-pane deep links are owned by SettingsModal, including their unsaved guard.
		if (focusTarget.pane === "config" || focusTarget.pane === "capabilities") return;
		const navigate = () => {
			setActiveTab(focusTarget.tab);
			persistTab(focusTarget.tab);
			setAnchor({ tab: focusTarget.tab, section: focusTarget.section });
		};
		if (requestRef.current) requestRef.current(navigate);
		else navigate();
	}, [focusTarget, persistTab, setActiveTab, setFocusTarget]);

	useEffect(() => {
		if (!anchor || activeTab !== anchor.tab) return;
		const section = anchor.section;
		if (!section) {
			setAnchor(null);
			return;
		}
		const elementId = `settings-section-${section}`;
		let cancelled = false;
		let timer = 0;
		const deadline = Date.now() + 2000;
		const tryScroll = () => {
			if (cancelled) return;
			const el = document.getElementById(elementId);
			if (el) {
				el.scrollIntoView({ block: "start", behavior: "smooth" });
				flashAnchor(el);
				setAnchor(null);
				return;
			}
			if (Date.now() < deadline) {
				timer = window.setTimeout(tryScroll, 50);
				return;
			}
			setAnchor(null);
		};
		timer = window.setTimeout(tryScroll, 0);
		return () => {
			cancelled = true;
			window.clearTimeout(timer);
		};
	}, [anchor, activeTab]);
}
