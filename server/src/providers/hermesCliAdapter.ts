import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import type { AppConfig } from "../config.js";
import {
  killProcessGroup,
  type AgentCliInvocationInput,
  type AgentCliInvocationResult,
} from "./agentCliTypes.js";

/**
 * Optional Headless Local CLI Agent Adapter (Hermes-compatible CLI, stream-json oneshot mode)
 * - Runs stateless single-turn text generation inside an isolated temp directory; optional toolset can be pinned via HERMES_CLI_TOOLSET.
 */
export async function invokeHermesCli(
  config: AppConfig,
  input: AgentCliInvocationInput
): Promise<AgentCliInvocationResult> {
  const startedAt = Date.now();
  await fs.mkdir(input.workDir, { recursive: true });
  const queryFile = path.join(input.workDir, "query.txt");
  await fs.writeFile(queryFile, input.promptText, "utf8");

  const args: string[] = [];
  const profile = input.profile?.trim();
  if (profile && profile !== "default") {
    args.push("-p", profile);
  }
  const cliToolset = (process.env.HERMES_CLI_TOOLSET || "").trim();
  args.push(
    "chat",
    "--query-file",
    queryFile,
    "--oneshot",
    "--format",
    "stream-json",
    "--in",
    input.workDir,
    ...(cliToolset ? ["-t", cliToolset] : []),
    "--max-turns",
    "1"
  );
  const model = input.model?.trim();
  if (model && model !== "default") {
    args.push("-m", model);
  }

  const timeoutMs = input.timeoutMs ?? 300_000;
  const silentWatchdogMs = input.silentWatchdogMs ?? 90_000;

  return new Promise<AgentCliInvocationResult>((resolve, reject) => {
    const child = spawn(config.hermesBin, args, {
      cwd: input.workDir,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        HOME: process.env.HOME || os.homedir(),
        NO_COLOR: "1",
        TERM: "dumb",
      },
    });

    let settled = false;
    let lineBuffer = "";
    let streamedText = "";
    let finalText = "";
    let stderrText = "";
    let detectedModel =
      model && model !== "default" ? model : config.hermesDefaultModel;
    let tokens: { input?: number; output?: number } | undefined;
    let resultExitCode: number | undefined;
    let lastActivityAt = Date.now();

    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearInterval(watchdogTimer);
      input.signal?.removeEventListener("abort", onAbort);
      reject(err);
    };

    const finishOk = (res: AgentCliInvocationResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      clearInterval(watchdogTimer);
      input.signal?.removeEventListener("abort", onAbort);
      resolve(res);
    };

    const onAbort = () => {
      killProcessGroup(child);
      finishErr(new Error("CANCELLED: 使用者已取消任務"));
    };

    if (input.signal?.aborted) {
      onAbort();
      return;
    }
    input.signal?.addEventListener("abort", onAbort);

    const hardTimer = setTimeout(() => {
      killProcessGroup(child);
      finishErr(
        new Error(`Hermes 執行超過硬上限 ${Math.round(timeoutMs / 1000)} 秒已自動終止`)
      );
    }, timeoutMs);

    const watchdogTimer = setInterval(() => {
      if (Date.now() - lastActivityAt > silentWatchdogMs) {
        killProcessGroup(child);
        finishErr(
          new Error(
            `Hermes 超過 ${Math.round(silentWatchdogMs / 1000)} 秒無任何輸出（Watchdog 逾時）`
          )
        );
      }
    }, 5000);

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const evType = String(obj.type || "");
        if (evType === "system") {
          const m = typeof obj.model === "string" ? obj.model : undefined;
          if (m) {
            detectedModel = m;
            input.onModelDetected?.(m);
          }
        } else if (evType === "text") {
          const chunk =
            typeof obj.text === "string"
              ? obj.text
              : typeof obj.delta === "string"
              ? obj.delta
              : typeof obj.content === "string"
              ? obj.content
              : "";
          if (chunk) {
            streamedText += chunk;
            input.onTextChunk(chunk);
          }
        } else if (evType === "result") {
          if (typeof obj.text === "string" && obj.text.length > 0) {
            finalText = obj.text;
          }
          if (typeof obj.model === "string" && obj.model.length > 0) {
            detectedModel = obj.model;
            input.onModelDetected?.(obj.model);
          }
          if (typeof obj.exit_code === "number") {
            resultExitCode = obj.exit_code;
          }
          if (obj.tokens && typeof obj.tokens === "object") {
            const t = obj.tokens as Record<string, unknown>;
            tokens = {
              input: typeof t.input === "number" ? t.input : undefined,
              output: typeof t.output === "number" ? t.output : undefined,
            };
          }
        } else if (evType === "error") {
          const msg =
            typeof obj.message === "string"
              ? obj.message
              : typeof obj.error === "string"
              ? obj.error
              : JSON.stringify(obj);
          stderrText += `\n${msg}`;
        }
      } catch {
        // 非 JSON 雜訊行略過不崩潰
      }
    };

    child.stdout.on("data", (buf: Buffer) => {
      lastActivityAt = Date.now();
      input.onBytes(buf.byteLength);
      lineBuffer += buf.toString("utf8");
      const lines = lineBuffer.split(/\r?\n/);
      lineBuffer = lines.pop() ?? "";
      for (const l of lines) handleLine(l);
    });

    child.stderr.on("data", (buf: Buffer) => {
      lastActivityAt = Date.now();
      stderrText += buf.toString("utf8");
      if (stderrText.length > 4000) stderrText = stderrText.slice(-4000);
    });

    child.on("error", (err) => {
      finishErr(new Error(`無法啟動 Hermes CLI (${config.hermesBin}): ${err.message}`));
    });

    child.on("close", (code) => {
      if (lineBuffer.trim()) handleLine(lineBuffer);
      const output = (finalText || streamedText).trim();
      const effectiveCode = resultExitCode ?? code ?? 0;
      if (effectiveCode !== 0 && !output) {
        finishErr(
          new Error(
            `Hermes 執行失敗 (exit ${effectiveCode}): ${stderrText.trim().slice(-400) || "無錯誤詳情"}`
          )
        );
        return;
      }
      if (!output) {
        finishErr(
          new Error(
            `Hermes 未回傳任何內容 (exit ${effectiveCode}): ${stderrText.trim().slice(-300)}`
          )
        );
        return;
      }
      finishOk({
        text: output,
        modelUsed: detectedModel,
        tokens,
        elapsedMs: Date.now() - startedAt,
      });
    });
  });
}
