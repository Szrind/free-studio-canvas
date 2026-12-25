import type { ChildProcess } from "node:child_process";

export interface AgentCliInvocationInput {
  runId: string;
  workDir: string;
  promptText: string;
  model?: string;
  profile?: string;
  timeoutMs?: number;
  silentWatchdogMs?: number;
  signal?: AbortSignal;
  onTextChunk: (delta: string) => void;
  onBytes: (bytes: number) => void;
  onModelDetected?: (model: string) => void;
}

export interface AgentCliInvocationResult {
  text: string;
  modelUsed: string;
  tokens?: { input?: number; output?: number };
  elapsedMs: number;
}

/**
 * 終止整個子行程群組（SIGTERM → 4s 後 SIGKILL），杜絕取消或逾時後產生殭屍行程
 */
export function killProcessGroup(child: ChildProcess): void {
  const pid = child.pid;
  if (!pid) return;
  try {
    if (process.platform !== "win32") {
      process.kill(-pid, "SIGTERM");
    } else {
      child.kill("SIGTERM");
    }
  } catch {
    // 進程可能已結束
  }
  const timer = setTimeout(() => {
    try {
      if (process.platform !== "win32") {
        process.kill(-pid, "SIGKILL");
      } else {
        child.kill("SIGKILL");
      }
    } catch {
      // 忽略
    }
  }, 4000);
  timer.unref();
}
