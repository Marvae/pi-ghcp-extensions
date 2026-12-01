# pi-ghcp-search

Web and X search for [Pi](https://pi.dev) through your GitHub Copilot subscription. No extra API keys.

- `web_search`: searches the public web with Copilot's hosted `web_search` (GPT, falling back to Grok).
- `x_search`: searches X, or reads a post, its thread, and its images or video from an `x.com` URL, with Grok's `x_search`.

Both work whatever model the session uses. Pi supplies the Copilot credential: the refreshed token, the account's own endpoint (individual, business, or enterprise), and Copilot's headers. Each call forces a search and fails rather than return an answer the model wrote without searching.

## Install

Log in once with `/login github-copilot`, then install the package:

```bash
pi install git:github.com/Marvae/pi-ghcp-search
```

Or try it for a single session without adding it to settings:

```bash
pi -e git:github.com/Marvae/pi-ghcp-search
```

Update later with:

```bash
pi update --extensions
```

## Choose the models

Each tool tries Copilot models in order and uses the first one Pi knows:

| Tool | Default order |
| --- | --- |
| `web_search` | `gpt-6-luna`, `gpt-5.4-nano`, `grok-4.7` |
| `x_search` | `grok-4.7` |

To use others, list them in `~/.pi/agent/ghcp-search.json`. Either key can be left out to keep its defaults:

```json
{
  "webModels": ["gpt-6-sol", "gpt-6-luna"],
  "xModels": ["grok-4.7"]
}
```

The file is read on every search, so changes apply without `/reload`. A model must be enabled for your Copilot plan.

<details>
<summary>Models that can search, and what a search costs</summary>

| Models | Tools | Cost per search |
| --- | --- | --- |
| `gpt-5.4-nano` | web | $0 (no price listed) |
| `gpt-6-luna`, `mai-code-2-flash`, `gpt-5.6-luna` | web | under $0.002 |
| `mai-code-2`, `gpt-6.1-terra`, `gpt-6-sol`, `gpt-6.1-sol`, `gpt-5.3-codex`, `gpt-6.2-sol` | web | $0.01 to $0.02 |
| `gpt-5.6-sol`, `gpt-6.2-astra`, `gpt-6-astra` | web | $0.03 to $0.08 |
| `grok-4.7` | web, X | $0.03 to $0.04 |

Measured on 2026-12-01 with Copilot's listed prices. In a three-question check, the MAI models and `gpt-5.6-sol` answered one question from an outdated page; the others got all three right.

</details>

## Caveats

Copilot's hosted `x_search` is not documented by GitHub and may change. Queries go to GitHub Copilot: send only public text, never secrets or private code.
