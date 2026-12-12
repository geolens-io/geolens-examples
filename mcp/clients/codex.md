# Codex CLI

Add a `[mcp_servers.geolens]` table to `~/.codex/config.toml`:

```toml
[mcp_servers.geolens]
command = "uvx"
args = ["geolens-mcp@1.37.0"]

[mcp_servers.geolens.env]
GEOLENS_INSTANCE = "https://demo.getgeolens.com"
GEOLENS_API_KEY = ""
GEOLENS_TOKEN = ""
```

For your own instance, change `GEOLENS_INSTANCE` and set `GEOLENS_API_KEY` in the same `env` table.
