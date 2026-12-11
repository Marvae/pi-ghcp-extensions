/**
 * Uploads request images to GitHub Copilot's chat attachments and sends their URLs, as
 * VS Code's Copilot Chat does when image upload is on, so the request body stays small.
 * Copilot fetches each attachment itself. Uploading needs a GitHub OAuth token; Pi's
 * Copilot login holds a GitHub App token that the upload endpoint refuses, so this uses
 * the GitHub CLI's (`gh auth token`). URLs are cached by image hash in a file, so every
 * request sends the same URL for the same image and the prompt-cache prefix holds.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

const UPLOAD_URL = "https://uploads.github.com/copilot/chat/attachments";
const CACHE = join(getAgentDir(), "ghcp-image-uploads.json");
const DATA_URL = /^data:(image\/[\w.+-]+);base64,/;

type ImagePart = { type: string; image_url?: { url: string; media_type?: string } };

export class Uploader {
	private readonly token: string | undefined;
	private readonly urls: Record<string, string> = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, "utf8")) : {};
	failed = false;

	constructor() {
		try {
			this.token = execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim() || undefined;
		} catch {
			this.token = undefined;
		}
	}

	get enabled(): boolean {
		return this.token !== undefined && !this.failed;
	}

	/** Replace every inline image of a Chat Completions payload with its attachment URL. False if one upload failed. */
	async rewrite(payload: { messages?: { content?: unknown }[] }): Promise<boolean> {
		const parts = (payload.messages ?? [])
			.flatMap((message) => (Array.isArray(message.content) ? (message.content as ImagePart[]) : []))
			.filter((part) => part.type === "image_url" && part.image_url && DATA_URL.test(part.image_url.url));
		const results = await Promise.all(parts.map((part) => this.urlFor(part.image_url!)));
		return results.every(Boolean);
	}

	/** Forget the cached URLs and stop uploading, after Copilot could not read an attachment. */
	reset(): void {
		this.failed = true;
		for (const key of Object.keys(this.urls)) delete this.urls[key];
		writeFileSync(CACHE, "{}\n");
	}

	private async urlFor(image: { url: string; media_type?: string }): Promise<boolean> {
		const [, mediaType] = DATA_URL.exec(image.url)!;
		const bytes = Buffer.from(image.url.slice(image.url.indexOf(",") + 1), "base64");
		const hash = createHash("sha256").update(bytes).digest("hex");
		let url = this.urls[hash];
		if (!url) {
			const name = `image.${mediaType.slice("image/".length)}`;
			const response = await fetch(`${UPLOAD_URL}?name=${name}&content_type=${mediaType}`, {
				method: "POST",
				headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/octet-stream", Accept: "application/json" },
				body: bytes,
			});
			if (!response.ok) {
				this.failed = true;
				return false;
			}
			url = ((await response.json()) as { url: string }).url;
			this.urls[hash] = url;
			writeFileSync(CACHE, `${JSON.stringify(this.urls)}\n`);
		}
		image.url = url;
		image.media_type = mediaType;
		return true;
	}
}
