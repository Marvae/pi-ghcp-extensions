# pi-ghcp-image-limits

Keeps [Pi](https://pi.dev) requests to GitHub Copilot under Copilot's 5 MiB request limit, so sessions full of screenshots stop failing with `413 Request Entity Too Large`.

## The problem

Copilot rejects any request body over 5 MiB with a bare `413 Request Entity Too Large`. Pi sends the whole conversation on every request, images included, so a session that reads a dozen screenshots crosses the limit long before its context window is full. Pi treats the 413 as a full context and compacts, but compaction keeps the recent messages, and the images are in them: the next request is just as big, and the session is stuck.

## What it does

Only for `github-copilot` models.

**With the GitHub CLI logged in (`gh auth login`)**, Gemini's images are uploaded to Copilot's chat attachments, the way VS Code's Copilot Chat does with image upload on, and the request carries only their URLs: twelve screenshots cost about 20 KB instead of 8 MB. Each image is uploaded once and its URL reused by content hash, so later requests repeat it and keep the prompt cache; GitHub keeps attachments for about 24 hours, so a URL is reused for 12. The attachments are only readable by Copilot, not at their URL; they go to Copilot either way. Pi's own Copilot login cannot upload (its GitHub App token is refused), so the GitHub CLI's token is used. Claude and GPT models keep inline images.

**Otherwise**, or when an upload fails:

- **Nothing changes until a request would pass 5 MiB.** Below the limit every image is sent.
- **Past it, the oldest images the model has already seen are left out of the request**, not out of the session, until the images that remain fit 2.5 MiB. Each one is replaced by a short note that says the model saw it earlier and which file to read again.
- **Images the model has not seen yet are never left out.** When they alone are over the limit, for example many large pasted images, Pi shows why instead of failing with a bare 413.
- **If Copilot still answers 413**, the extension trims earlier for the rest of the session.

When images are left out, they leave the request in batches, not one per turn, so the requests between two trims keep the same prefix and keep hitting the prompt cache.

## Install

```bash
pi install npm:pi-ghcp-image-limits
```

## Configuration

Optional, in `~/.pi/agent/ghcp-image-limits.json` (sizes in bytes, read at session start):

```json
{
  "maxRequestBytes": 5242880,
  "imageBudgetBytes": 2621440
}
```

Smaller images also help: a per-model resize in `~/.pi/agent/models.json` makes each new image cheaper, for example:

```json
{
  "providers": {
    "github-copilot": {
      "modelOverrides": {
        "gemini-4-neon": {
          "inputLimits": { "images": { "resize": { "maxWidth": 1600, "maxHeight": 1600, "maxBytes": 262144, "jpegQuality": 75 } } }
        }
      }
    }
  }
}
```

## Where the numbers come from

VS Code's Copilot Chat caps tool images at "half the CAPI body-size limit (5 MB)" (`extensions/copilot/src/extension/prompts/node/panel/toolCalling.tsx`). Measured against Copilot: a 5.15 MiB body gets `413 Request Entity Too Large`, a 4.96 MiB body passes the size check.
