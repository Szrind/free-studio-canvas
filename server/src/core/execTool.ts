import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { StudioError } from "@studio/shared";

const execFileAsync = promisify(execFile);

export interface ExecResult {
  stdout: string;
  stderr: string;
}

/**
 * 安全的子進程呼叫封裝（直接 execFile，零 shell 注入風險）
 */
export async function runMediaTool(
  binary: string,
  args: string[],
  options: { timeoutMs?: number; maxBufferBytes?: number; cwd?: string } = {}
): Promise<ExecResult> {
  try {
    const res = await execFileAsync(binary, args, {
      timeout: options.timeoutMs ?? 180_000,
      maxBuffer: options.maxBufferBytes ?? 32 * 1024 * 1024,
      cwd: options.cwd,
      windowsHide: true,
    });
    return {
      stdout: String(res.stdout ?? ""),
      stderr: String(res.stderr ?? ""),
    };
  } catch (err) {
    const e = err as Error & { stderr?: string; stdout?: string; code?: string | number };
    const stderrTail = String(e.stderr ?? "").slice(-800);
    throw new StudioError(
      "MEDIA_TOOL_ERROR",
      `執行工具失敗 (${binary}): ${e.message}`,
      500,
      {
        binary,
        exitCode: e.code,
        stderrTail,
      }
    );
  }
}

export async function probeToolVersion(binary: string, flag = "-version"): Promise<string | null> {
  try {
    const { stdout, stderr } = await runMediaTool(binary, [flag], { timeoutMs: 8000 });
    const firstLine = (stdout || stderr).split(/\r?\n/).find((l) => l.trim().length > 0);
    return firstLine?.trim() ?? null;
  } catch {
    return null;
  }
}
