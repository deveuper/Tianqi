export type HyperFramesProjectResult = { ok: true; projectPath: string; studioUrl: string } | { ok: false; error: string; projectPath?: string };

export type HyperFramesStopResult = { ok: true } | { ok: false; error: string };

export type HyperFramesRenderResult = { ok: true; outputPath: string; sizeBytes: number } | { ok: false; error: string };
