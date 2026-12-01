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
| `web_search` | `gpt-5.6-luna`, `gpt-5.6-sol`, `grok-4.6` |
| `x_search` | `grok-4.6`, `grok-4.7` |

To use others, list them in `~/.pi/agent/ghcp-search.json`. Either key can be left out to keep its defaults:

```json
{
  "webModels": ["gpt-6-luna", "grok-4.7"],
  "xModels": ["grok-4.7"]
}
```

The file is read on every search, so changes apply without `/reload`.

## Caveats

Copilot's hosted `x_search` is not documented by GitHub and may change. Queries go to GitHub Copilot: send only public text, never secrets or private code.
