import type { AppConfig } from "../config.js";
import type {
  AgentCliInvocationInput,
  AgentCliInvocationResult,
} from "./agentCliTypes.js";

/**
 * 通用 OpenAI-Compatible 文字模型直連配接器（支援串流 SSE 與一般 JSON 回應）
 * 一套程式碼相容 OpenAI、OpenRouter、Gemini OpenAI Endpoint、DeepSeek、
 * Venice 文字模型、Anthropic Proxy，以及本機 Ollama / vLLM / LM Studio。
 */
export async function invokeOpenAiCompatibleLlm(
  config: AppConfig,
  input: AgentCliInvocationInput
): Promise<AgentCliInvocationResult> {
  const startedAt = Date.now();
  const baseUrl = (config.llmBaseUrl || "https://api.openai.com/v1").replace(/\/+$/, "");
  const model =
    input.model && input.model !== "default" ? input.model.trim() : config.llmModel || "gpt-4o-mini";

  const isLocalEndpoint = /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|host\.docker\.internal)(:|\/|$)/i.test(
    baseUrl
  );
  if (!config.llmApiKey && !isLocalEndpoint) {
    throw new Error(
      "尚未設定 LLM_API_KEY。請在 .env 填入您的 OpenAI-Compatible API Key（或設為本機 Ollama 網址），或將 IDEA_AGENT_MODE 維持 mock 模式。"
    );
  }

  const endpoint = baseUrl.endsWith("/chat/completions")
    ? baseUrl
    : `${baseUrl}/chat/completions`;

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (config.llmApiKey) {
    headers.Authorization = `Bearer ${config.llmApiKey}`;
  }

  const timeoutMs = input.timeoutMs ?? 240_000;
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  if (input.signal) {
    if (input.signal.aborted) {
      throw new Error("CANCELLED: 使用者已中止文字編導任務");
    }
    input.signal.addEventListener("abort", onParentAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref();

  try {
    input.onModelDetected?.(model);
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: true,
        temperature: 0.7,
        messages: [
          {
            role: "system",
            content:
              "You are a disciplined cinema director & screenwriting assistant inside Free Studio Canvas. Follow every formatting, JSON schema, and locked-shot constraint strictly.",
          },
          { role: "user", content: input.promptText },
        ],
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      const safeErr = errBody
        .replace(/(Bearer\s+|sk-|AIza)[^\s"'\\]+/gi, "$1[REDACTED]")
        .slice(0, 320);
      throw new Error(`LLM API 回傳錯誤 (${res.status})：${safeErr || res.statusText}`);
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    let fullText = "";
    let bytesReceived = 0;
    let tokens: { input?: number; output?: number } | undefined;

    if (contentType.includes("text/event-stream") && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        bytesReceived += value.byteLength;
        input.onBytes?.(value.byteLength);

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() ?? "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          try {
            const parsed = JSON.parse(payload) as {
              model?: string;
              choices?: Array<{ delta?: { content?: string } }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            if (parsed.model) input.onModelDetected?.(parsed.model);
            const delta = parsed.choices?.[0]?.delta?.content;
            if (typeof delta === "string" && delta.length > 0) {
              fullText += delta;
              input.onTextChunk?.(delta);
            }
            if (parsed.usage) {
              tokens = {
                input: parsed.usage.prompt_tokens,
                output: parsed.usage.completion_tokens,
              };
            }
          } catch {
            // 忽略非完整 JSON 片段
          }
        }
      }
    } else {
      const rawBody = await res.text();
      bytesReceived = Buffer.byteLength(rawBody, "utf8");
      input.onBytes?.(bytesReceived);
      const parsed = JSON.parse(rawBody) as {
        model?: string;
        choices?: Array<{ message?: { content?: string } }>;
        usage?: { prompt_tokens?: number; completion_tokens?: number };
      };
      if (parsed.model) input.onModelDetected?.(parsed.model);
      fullText = parsed.choices?.[0]?.message?.content ?? "";
      if (fullText) input.onTextChunk?.(fullText);
      if (parsed.usage) {
        tokens = {
          input: parsed.usage.prompt_tokens,
          output: parsed.usage.completion_tokens,
        };
      }
    }

    if (!fullText.trim()) {
      throw new Error("LLM API 回傳空內容，請檢查 LLM_MODEL 與端點設定。");
    }

    return {
      text: fullText.trim(),
      modelUsed: model,
      elapsedMs: Date.now() - startedAt,
      tokens,
    };
  } catch (err) {
    if (input.signal?.aborted) {
      throw new Error("CANCELLED: 使用者已中止文字編導任務");
    }
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`LLM 請求超過 ${Math.round(timeoutMs / 1000)} 秒逾時已中止`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (input.signal) {
      input.signal.removeEventListener("abort", onParentAbort);
    }
  }
}
