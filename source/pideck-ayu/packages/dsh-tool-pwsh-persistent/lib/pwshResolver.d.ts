export type PwshPathResolverOptions = {
    configuredPath?: string;
    platform: NodeJS.Platform;
};
/**
 * 直通官方 @deepseek-ai/dsh-pwsh-local 的候选路径构建（纯函数，无磁盘访问）。
 * 与普通 pwsh 工具共用同一份候选顺序，避免两套 resolver 行为漂移。
 */
export declare function candidatePwshPaths(env: NodeJS.ProcessEnv): string[];
/**
 * 直接复用官方 @deepseek-ai/dsh-pwsh-local 的 resolver：显式 pwshPath 优先，
 * Windows 依次扫描标准 PS7、PATH 内绝对 pwsh.exe（lstat 接受 Store alias）、
 * Windows PowerShell 5.1，最后回退裸 `pwsh`；其它平台返回 `pwsh`。
 * 持久 shell 与普通 pwsh 因此永远解析到同一个可执行文件。
 */
export declare function resolvePwshPath(options: PwshPathResolverOptions): string;
/** Add an actionable diagnostic to errors raised while the shell starts. */
export declare function formatPwshStartupError(error: unknown, pwshPath: string): Error;
