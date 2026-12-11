# pi-ghcp-image-limits

Keeps [Pi](https://pi.dev) sessions with many images going on GitHub Copilot, instead of failing with `413 Request Entity Too Large`.

## The problem

Copilot rejects requests over 5 MiB with a bare `413`. Pi sends the whole conversation on every request, images included, so a session that reads a dozen screenshots hits the limit while most of its context window is free. Pi then compacts, but compaction keeps the recent messages, and the images are in them, so the retry fails the same way.

## What it does

Only for `github-copilot` models.

- **With the GitHub CLI logged in (`gh auth login`, with the account you use Copilot with)**, Gemini's images are uploaded as Copilot chat attachments, as VS Code's Copilot Chat does, and requests carry only their URLs: twelve screenshots cost about 20 KB instead of 8 MB. Pi's own Copilot login can't upload (the endpoint refuses its GitHub App token), so the GitHub CLI's token is used. Attachments are readable only by Copilot.
- **Otherwise, when Copilot answers 413**, the oldest images the model has already seen are replaced with a note naming the file to read again, until the images left fit 2.5 MiB (VS Code's image budget). Pi retries instead of compacting. The replacement is a `context_edit`, so `/tree` can undo it.

If the images the model hasn't seen yet are over the limit by themselves, Pi says so instead.

## Install

```bash
pi install npm:pi-ghcp-image-limits
```

## Where the 5 MiB comes from

VS Code's Copilot Chat sizes its image budget as "half the CAPI body-size limit (5 MB)" (`extensions/copilot/src/extension/prompts/node/panel/toolCalling.tsx`). Measured against Copilot: a 5.15 MiB request gets 413, a 4.96 MiB one goes through.
