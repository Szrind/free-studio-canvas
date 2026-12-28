import React from "react";
import { RefreshCw, AlertTriangle } from "lucide-react";
import { useIdeaStore } from "../ideaStore";
import { trDom } from "../utils/uiLang";

interface State {
  hasError: boolean;
  message: string;
}

export class LazyChunkErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { hasError: false, message: "" };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message:
        error?.message ||
        trDom("載入畫布模組時發生錯誤", "Failed to load canvas module"),
    };
  }

  componentDidCatch() {
    useIdeaStore.getState().flushDraftsToStorage();
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="flex h-full w-full items-center justify-center bg-obsidian obsidian-grid p-6">
        <div className="chamfer-card gold-border-glow flex w-full max-w-md flex-col items-center border border-gold-border bg-surface p-6 text-center space-y-3.5">
          <div className="chamfer-sm flex h-12 w-12 items-center justify-center border border-signal/60 bg-signal/15 text-signal-bright">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="text-sm font-bold text-ink">
            {trDom(
              "偵測到後端已部署更新版本（已為您安全保留草稿）",
              "A newer Studio build is deployed (your drafts are safely saved)"
            )}
          </div>
          <div className="max-w-sm font-mono-tech text-xs text-zinc-400 break-words">
            {this.state.message}
          </div>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="chamfer-sm inline-flex items-center gap-1.5 bg-gold px-4 py-2 text-xs font-bold text-obsidian hover:bg-gold-light transition-colors"
          >
            <RefreshCw className="h-4 w-4" />
            {trDom("立即重新載入最新版", "Reload Latest Version")}
          </button>
        </div>
      </div>
    );
  }
}
