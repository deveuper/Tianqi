import z from "@deepseek-ai/schemastery";
export { parsePwshCommandOutput, pwshPromptCompleted, quoteForPwsh, stripPwshControl, wrapPwshCommand, } from "./protocol.js";
export { candidatePwshPaths, formatPwshStartupError, resolvePwshPath, } from "./pwshResolver.js";
declare const name = "tool-pwsh-persistent";
declare const inject: string[];
/** 运行时配置：pwsh 路径 / 命令超时 / 输出上限 / 工具描述。 */
declare const Config: z<Schemastery.ObjectS<{
    pwshPath: z<string, string>;
    timeoutMs: z<number, number>;
    maxOutputChars: z<number, number>;
    startupTimeoutMs: z<number, number>;
    description: z<string, string>;
}>, Schemastery.ObjectT<{
    pwshPath: z<string, string>;
    timeoutMs: z<number, number>;
    maxOutputChars: z<number, number>;
    startupTimeoutMs: z<number, number>;
    description: z<string, string>;
}>>;
declare function apply(ctx: {
    tools: {
        register(def: unknown): void;
    };
    effect(fn: () => (() => void | Promise<void>) | void, label: string): void;
}, config: Record<string, unknown>): void;
export { Config, apply, inject, name };
