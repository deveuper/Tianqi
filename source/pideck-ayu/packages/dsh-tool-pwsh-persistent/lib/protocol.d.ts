/**
 * 持久 pwsh 的 marker 协议（纯函数，无 node-pty / import.meta）。
 *
 * 单测走 CJS transpile，不能加载带 import.meta.url 的入口。
 */
declare const SHELL_PROMPT = "__DSH_PERSISTENT_PWSH_PROMPT__";
export declare function stripPwshControl(text: string): string;
/** 提示符是否已完成（viewport 去控制序列后以提示符结尾 = shell 空闲）。 */
export declare function pwshPromptCompleted(viewport: string): boolean;
/**
 * 双引号字符串转义（PowerShell 双引号字面量内用反引号转义）。
 *
 * 为什么不用单引号字符串 + `''`：命令文本会原样写进 ConPTY 输入，
 * node-pty/ConPTY 的行输入会吞掉 LF（实测多行命令被压成一行，
 * `$a = 1\n$b = 2` 变成 `1$b` 报错），而单引号字符串又不允许字面换行，
 * 双重失效。官方 dsh-tool-pwsh-persistent 同用本方案。
 *
 * 转义顺序必须反引号优先（保证本函数插入的转义不再被二次转义），
 * 然后 `$`（防 wrapper 构建期展开）、`\r`（删除）、`\n`→`n``、
 * ESC→`` `e ``。这样多行命令和原始控制字符都落在**一条物理输入行**上，
 * 交给 Invoke-Expression 执行时再还原为真正的多行脚本。
 */
export declare function quoteForPwsh(value: string): string;
/**
 * 包装命令：start marker → Invoke-Expression 执行 → end marker + 退出码。
 * 退出码语义：原生命令（git 等）取 $LASTEXITCODE；cmdlet 终止错误 catch 置 1；
 * 其余按 $?（上一条命令成败）归一。
 *
 * 命令体经 quoteForPwsh 压成单行物理输入后包进双引号字符串：
 * ConPTY 行输入会吞换行，所有命令必须落在一条输入行上（见 quoteForPwsh 注释）。
 *
 * conpty 折行鲁棒性：end marker 与退出码用两条独立语句输出——即使被拆开，
 * 解析端也能在 end marker 之后取到数字退出码。
 */
export declare function wrapPwshCommand(command: string, marker: {
    start: string;
    end: string;
}): string;
/**
 * 从滚动缓冲提取命令结果：end marker 前的最后一个 start marker 起（命令回显行也含
 * start 文本，lastIndexOf 天然跳过回显）；返回文本 + 退出码。命令未完成返回 undefined。
 */
export declare function parsePwshCommandOutput(text: string, marker: {
    start: string;
    end: string;
}): {
    text: string;
    exitCode: number;
} | undefined;
export { SHELL_PROMPT };
