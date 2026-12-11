# pi-ghcp-image

A `generate_image` tool for [Pi](https://pi.dev) that generates and edits images with GitHub Copilot's `gpt-image-2.5-flare`, on your Copilot subscription.

- **Generate**: describe the picture; the tool saves a PNG (`image-<time>.png` in the working directory, or `path`) and shows it to the model.
- **Edit**: pass existing files in `images` (PNG, JPEG or WebP) and describe the change; they are also used as references.
- **Size**: `1024x1024`, `1536x1024`, `1024x1536` or `auto`. **Quality**: `low`, `medium`, `high` or `auto`.
- **Cost** shows in Pi's footer, priced from Copilot's own usage report: a low quality 1024x1024 image cost about $0.006, an edit of one about $0.014.

## Install

Log in once with `/login github-copilot`, then:

```bash
pi install npm:pi-ghcp-image
```
