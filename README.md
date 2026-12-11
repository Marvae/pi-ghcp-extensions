# pi-ghcp-extensions

[Pi](https://pi.dev) extensions that use your GitHub Copilot subscription.

| Package | What it does |
| --- | --- |
| [`pi-ghcp-search`](packages/search) | `web_search` and `x_search` tools through Copilot's hosted search, no extra API keys |
| [`pi-ghcp-image`](packages/image) | `generate_image` tool: generate and edit images with Copilot's gpt-image-2.5-flare |
| [`pi-ghcp-image-limits`](packages/image-limits) | Keeps requests under Copilot's 5 MiB limit (uploads images when the GitHub CLI is logged in), so image-heavy sessions stop failing with 413 |

## Install

One package from npm:

```bash
pi install npm:pi-ghcp-search
pi install npm:pi-ghcp-image-limits
pi install npm:pi-ghcp-image
```

Or everything from this repository:

```bash
pi install git:github.com/Marvae/pi-ghcp-extensions
```

To load only some of them from the repository, filter `extensions` in the package entry in `~/.pi/agent/settings.json`, for example `"extensions": ["packages/search/index.ts"]`.

## Development

```bash
npm test
```

Each package is plain TypeScript that Pi loads directly; there is no build step.
