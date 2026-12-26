# Connecting Your AI Agent to Free Studio Canvas (26 MCP Tools)

Free Studio Canvas supports **Streamable HTTP MCP** (`/mcp`) and a **stdio MCP proxy** (`npm run mcp:stdio`).
Both transports share the **exact same 26-tool validation and output schema** because `stdioProxy` forwards directly to `${STUDIO_BASE_URL}/mcp`.

- Replace `YOUR_STUDIO_URL` with:
  - `http://127.0.0.1:41730` when your AI Agent runs on the **same machine** as Free Studio Canvas, OR
  - your private HTTPS address (e.g., `https://your-host.tailXXXX.ts.net:41730` or `https://studio.yourdomain.com`) when connecting from a **remote device / laptop**.
- Replace `YOUR_STUDIO_TOKEN` with the `STUDIO_AUTH_TOKEN` stored in your `.env` file (strongly recommended on every deployment, including localhost).

---

## 1. Streamable HTTP MCP (Recommended — Works Locally & Remotely)

### Antigravity / Cursor / Windsurf / Claude Desktop (HTTP-capable MCP config)

```json
{
  "mcpServers": {
    "free_studio_canvas": {
      "url": "YOUR_STUDIO_URL/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_STUDIO_TOKEN"
      }
    }
  }
}
```

### Claude Code CLI

```bash
claude mcp add --transport http free-studio-canvas YOUR_STUDIO_URL/mcp \
  --header "Authorization: Bearer YOUR_STUDIO_TOKEN"
```

### Codex CLI (`~/.codex/config.toml`)

First export `STUDIO_AUTH_TOKEN` in the shell environment where you launch Codex (matching `.env`):
```bash
export STUDIO_AUTH_TOKEN="YOUR_STUDIO_TOKEN"
```

Then add to `~/.codex/config.toml`:
```toml
[mcp_servers.free_studio_canvas]
url = "YOUR_STUDIO_URL/mcp"
bearer_token_env_var = "STUDIO_AUTH_TOKEN"
```

### Hermes / OpenClaw (`config.yaml`)

```yaml
mcp_servers:
  free_studio_canvas:
    url: "YOUR_STUDIO_URL/mcp"
    headers:
      Authorization: "Bearer YOUR_STUDIO_TOKEN"
```

---

## 2. Stdio MCP Proxy (For Clients That Only Support Local Stdio)

> **Important Prerequisite**: `stdioProxy.js` is a thin proxy — it **does not start the studio server**. Make sure Free Studio Canvas is already built (`npm run build`) and running (`npm start`, `systemd`, or `docker compose up -d`) before your MCP client spawns it, otherwise tool calls will return `DAEMON_UNREACHABLE`.

```json
{
  "mcpServers": {
    "free_studio_canvas": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/free-studio-canvas/server/dist/mcp/stdioProxy.js"],
      "env": {
        "STUDIO_BASE_URL": "YOUR_STUDIO_URL",
        "STUDIO_AUTH_TOKEN": "YOUR_STUDIO_TOKEN"
      }
    }
  }
}
```
