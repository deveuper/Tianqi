# 天启工作台视觉规范

浅色使用纸白画布、冷灰导航和蓝色主操作。深色使用墨蓝画布和提亮的面板，重点操作使用浅蓝。主会话保留较大的阅读区域，文件、搜索和设置沿用紧凑的桌面布局。

| 角色 | 浅色 | 深色 |
| --- | --- | --- |
| 画布 | `#f6f4ef` | `#141924` |
| 导航 | `#ecedf1` | `#111621` |
| 列表与弹层 | `#fdfbf7` | `#202736` |
| 主文字 | `#1d2435` | `#edf0f8` |
| 主操作 | `#354994` | `#aebcff` |

主题色的运行时来源是 `src/renderer/src/styles/foundation.css`，组件样式在 `src/renderer/src/styles/workspaceDesign.css`。自定义主题继续使用已有设置。标题和导航使用本地 Geist Sans，中文沿用系统字体回退。品牌标与欢迎页的流程插图是原创 SVG。应用内品牌标、启动图和系统图标使用同一个 `build/deveagent.svg`。更新品牌标后运行 `node scripts/make-icon.js --deveagent`。

品牌标使用 `#243774` 实色圆角底与 `#fffdf7` 实心 π。短钩、左脚与横梁共用同一剪影，按 16、24、32、64 px 检查。公开截图使用全新空白配置和 12 个内置配色。 [Fluent 2 图标尺寸与可辨识度](https://fluent2.microsoft.design/iconography/)

主要导航和常用操作使用 Phosphor duotone。矢量路径固定在提交 `2b75f3ad12b420c9504ef05df8d2564a28f8500e`，同一个组件库负责尺寸与颜色。Geist Sans 使用 1.9.2。MIT 与 OFL 许可随桌面包保存在 `out/renderer/licenses`。

- 侧栏与标题区域参考 Linear 的信息层级和密度。 [Linear 设计说明](https://linear.app/now/behind-the-latest-design-refresh)
- 搜索参考 Raycast 的键盘操作和一致的结果布局。 [Raycast 设计说明](https://www.raycast.com/blog/a-fresh-look-and-feel)
- 矢量图标和字体来自各项目的官方资源。 [Phosphor Icons](https://phosphoricons.com/) · [Geist](https://vercel.com/font)

欢迎插图随宽度收起，按键与状态仍可见。动效限于进入和交互反馈，遵从系统的减少动效设置。
