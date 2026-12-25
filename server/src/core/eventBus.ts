import { EventEmitter } from "node:events";
import type { StudioEvent } from "@studio/shared";

export type StudioEventListener = (event: StudioEvent) => void;

/**
 * 輕量級 SSE 即時推播匯流排
 * 確保任何來自 Web UI、Streamable HTTP MCP 或 stdio Proxy 的變更都能秒級同步到瀏覽器
 */
export class StudioEventBus {
  private readonly emitter = new EventEmitter();

  constructor() {
    this.emitter.setMaxListeners(200);
  }

  publish(
    projectId: string,
    type: StudioEvent["type"],
    payload: Record<string, unknown> = {}
  ): StudioEvent {
    const event: StudioEvent = {
      type,
      projectId,
      timestamp: new Date().toISOString(),
      payload,
    };
    this.emitter.emit(`project:${projectId}`, event);
    this.emitter.emit("project:*", event);
    return event;
  }

  subscribe(projectId: string, listener: StudioEventListener): () => void {
    const channel = `project:${projectId}`;
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }

  subscribeAll(listener: StudioEventListener): () => void {
    this.emitter.on("project:*", listener);
    return () => {
      this.emitter.off("project:*", listener);
    };
  }
}
