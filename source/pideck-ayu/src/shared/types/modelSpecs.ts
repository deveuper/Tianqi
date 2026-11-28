/** Pi models.json thinking-level mapping. null explicitly disables a level. */
export type ThinkingLevelMap = Partial<Record<"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max", string | null>>;

export type ModelSpecSource = "listing" | "pi-ai" | "pi-runtime" | "pi-installed";
export type ModelSpecMatchKind = "provider-id" | "model-id" | "id-tail" | "name-alias";

/**
 * 模型规格匹配结果（context / 输出上限 / 推理 / 视觉）。
 *
 * 按供应商、已知接口地址及模型标识匹配；第三方别名只采用受控模板。
 * 调用方仅补空值，保留用户的 endpoint、认证、协议与显式覆盖。
 */
export type ModelSpec = {
	/** 目录来源协议；wire 映射只能用于明确相同的协议，未知时不自动复制。 */
	api?: string;
	/** 上下文窗口（token 数） */
	contextWindow?: number;
	/** 建议单次输出上限（token 数） */
	maxTokens?: number;
	/** 推理模型（仅当目录明确支持时置 true） */
	reasoning?: boolean;
	/** 完整输入模态；存在时优先于 images，便于把文本模型也显式配置为 text-only。 */
	input?: Array<"text" | "image">;
	/** 支持图片输入（兼容旧调用方；input 存在时由它推导）。 */
	images?: boolean;
	/** Pi 的规范档位 → provider wire 值映射；用于保留 xhigh/max 等模型特有档位。 */
	thinkingLevelMap?: ThinkingLevelMap;
	/** 命中来源 */
	source: ModelSpecSource;
	/** 匹配方式：名称别名是受控候选，不会覆盖用户字段。 */
	matchKind?: ModelSpecMatchKind;
	/** 匹配到的规范模型 id */
	matchedId?: string;
};
