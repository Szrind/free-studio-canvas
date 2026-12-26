import fs from "node:fs/promises";
import os from "node:os";
import { spawn } from "node:child_process";
import type { AppConfig } from "../config.js";
import {
  killProcessGroup,
  type AgentCliInvocationInput,
  type AgentCliInvocationResult,
} from "./agentCliTypes.js";

/**
 * Headless AGY CLI Adapter (optional external CLI mode, stream-json protocol)
 * - Forces `--sandbox --disable-slash-commands` (never passes `--dangerously-skip-permissions`)
 * - Optional proxy env vars are injected strictly into this child process without affecting main HTTP requests
 * - Stateless oneshot execution inside an isolated temporary work directory without mutating any persistent workspace
 */
export async function invokeAgyCli(
  config: AppConfig,
  input: AgentCliInvocationInput
): Promise<AgentCliInvocationResult> {
  const startedAt = Date.now();
  await fs.mkdir(input.workDir, { recursive: true });

  const requestedModel = input.model?.trim() || config.agyDefaultModel;
  const args: string[] = [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--sandbox",
    "--disable-slash-commands",
    "--print-timeout",
    "300s",
  ];
  if (requestedModel && requestedModel !== "default") {
    args.push("--model", requestedModel);
  }
  // Pass empty `-p=` so prompt content is fed cleanly over NDJSON stdin in stream-json mode
  args.push("-p=");

  const timeoutMs = input.timeoutMs ?? 300_000;
  const silentWatchdogMs = input.silentWatchdogMs ?? 90_000;

  return new Promise<AgentCliInvocationResult>((resolve, reject) => {
    const child = spawn(config.agyBin, args, {
      cwd: input.workDir,
      detached: process.platform !== "win32",
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        HOME: process.env.HOME || os.homedir(),
        ...(config.cliHttpProxyUrl
          ? {
              HTTPS_PROXY: config.cliHttpProxyUrl,
              HTTP_PROXY: config.cliHttpProxyUrl,
            }
          : {}),
        ...(config.cliSocksProxyUrl ? { ALL_PROXY: config.cliSocksProxyUrl } : {}),
        NO_PROXY: process.env.NO_PROXY || "localhost,127.0.0.1,::1",
        NO_COLOR: "1",
        TERM: "dumb",
      },
    });

    let settled = false;
    let lineBuffer = "";
    let streamedText = "";
    let finalText = "";
    let resultError = "";
    let stderrText = "";
    let detectedModel = requestedModel;
    let tokens: { input?: number; output?: number } | undefined;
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
        new Error(`AGY 執行超過硬上限 ${Math.round(timeoutMs / 1000)} 秒已自動終止`)
      );
    }, timeoutMs);

    const watchdogTimer = setInterval(() => {
      if (Date.now() - lastActivityAt > silentWatchdogMs) {
        killProcessGroup(child);
        finishErr(
          new Error(
            `AGY 超過 ${Math.round(silentWatchdogMs / 1000)} 秒無任何輸出（Watchdog 逾時）`
          )
        );
      }
    }, 5000);

    const handleLine = (line: string) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const ev = String(obj.event || obj.type || "");

        if (ev === "init") {
          const initObj = obj.init as Record<string, unknown> | undefined;
          if (initObj && typeof initObj.model === "string" && initObj.model) {
            detectedModel = initObj.model;
            input.onModelDetected?.(initObj.model);
          }
        } else if (ev === "step_update") {
          const su = obj.step_update as Record<string, unknown> | undefined;
          if (
            su &&
            su.step_type === "agent_response" &&
            typeof su.text_delta === "string" &&
            su.text_delta.length > 0
          ) {
            streamedText += su.text_delta;
            input.onTextChunk(su.text_delta);
          }
        } else if (ev === "result") {
          const resObj = (obj.result && typeof obj.result === "object"
            ? obj.result
            : obj) as Record<string, unknown>;

          if (typeof resObj.response === "string" && resObj.response.length > 0) {
            finalText = resObj.response;
          } else if (typeof resObj.text === "string" && resObj.text.length > 0) {
            finalText = resObj.text;
          }

          if (resObj.status === "ERROR" && typeof resObj.error === "string") {
            resultError = resObj.error;
          }

          const usage = (resObj.usage ?? resObj.tokens) as
            | Record<string, unknown>
            | undefined;
          if (usage && typeof usage === "object") {
            tokens = {
              input:
                typeof usage.input_tokens === "number"
                  ? usage.input_tokens
                  : typeof usage.input === "number"
                  ? usage.input
                  : undefined,
              output:
                typeof usage.output_tokens === "number"
                  ? usage.output_tokens
                  : typeof usage.output === "number"
                  ? usage.output
                  : undefined,
            };
          }
        } else if (ev === "error") {
          const msg =
            typeof obj.message === "string"
              ? obj.message
              : typeof obj.error === "string"
              ? obj.error
              : JSON.stringify(obj);
          stderrText += `\n${msg}`;
        }
      } catch {
        // 忽略非 JSON 警告行（例如 stderr 轉出之提示）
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
      finishErr(new Error(`無法啟動 AGY CLI (${config.agyBin}): ${err.message}`));
    });

    child.on("close", (code) => {
      if (lineBuffer.trim()) handleLine(lineBuffer);
      const output = (finalText || streamedText).trim();
      if (resultError && !output) {
        finishErr(new Error(`AGY 回報錯誤: ${resultError}`));
        return;
      }
      if ((code ?? 0) !== 0 && !output) {
        finishErr(
          new Error(
            `AGY 執行失敗 (exit ${code}): ${stderrText.trim().slice(-400) || "請確認網路連線、代理設定與 AGY 登入狀態"}`
          )
        );
        return;
      }
      if (!output) {
        finishErr(
          new Error(
            `AGY 未回傳任何內容 (exit ${code}): ${stderrText.trim().slice(-300)}`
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

    // Standard stream-json NDJSON user input envelope
    const stdinPayload =
      JSON.stringify({
        event: "user",
        message: {
          content: input.promptText,
        },
      }) + "\n";

    child.stdin.on("error", () => {
      // 子行程提前結束時忽略 EPIPE
    });
    child.stdin.end(stdinPayload, "utf8");
  });
}
