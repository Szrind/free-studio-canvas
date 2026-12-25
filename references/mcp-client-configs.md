# Connecting Your AI Agent to Free Studio Canvas (26 MCP Tools)

Free Studio Canvas supports **Streamable HTTP MCP** (`/mcp`) and a **stdio MCP proxy** (`npm run mcp:stdio`).
Replace `YOUR_STUDIO_TOKEN` with the `STUDIO_AUTH_TOKEN` from your `.env` (omit the `Authorization` header only if you left `STUDIO_AUTH_TOKEN` blank on localhost).

---

## 1. Streamable HTTP MCP (Recommended — Works Remotely & Locally)

### Antigravity / Cursor / Windsurf / Claude Desktop (HTTP-capable MCP config)

```json
{
  "mcpServers": {
    "free_studio_canvas": {
      "url": "http://127.0.0.1:41730/mcp",
      "headers": {
        "Authorization": "Bearer YOUR_STUDIO_TOKEN"
      }
    }
  }
}
```

### Claude Code CLI

```bash
claude mcp add --transport http free-studio-canvas http://127.0.0.1:41730/mcp \
  --header "Authorization: Bearer YOUR_STUDIO_TOKEN"
```

### Codex CLI (`~/.codex/config.toml`)

```toml
[mcp_servers.free_studio_canvas]
url = "http://127.0.0.1:41730/mcp"
bearer_token_env_var = "STUDIO_AUTH_TOKEN"
```

### Hermes / OpenClaw (`config.yaml`)

```yaml
mcp_servers:
  free_studio_canvas:
    url: "http://127.0.0.1:41730/mcp"
    headers:
      Authorization: "Bearer YOUR_STUDIO_TOKEN"
```

---

## 2. Stdio MCP Proxy (For Clients That Only Support Local Stdio)

```json
{
  "mcpServers": {
    "free_studio_canvas": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/free-studio-canvas/server/dist/mcp/stdioProxy.js"],
      "env": {
        "STUDIO_BASE_URL": "http://127.0.0.1:41730",
        "STUDIO_AUTH_TOKEN": "YOUR_STUDIO_TOKEN"
      }
    }
  }
}
```
