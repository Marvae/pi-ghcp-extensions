/**
 * Uploads Gemini's request images to Copilot's chat attachments and sends their URLs, as
 * VS Code's Copilot Chat does. Uploading needs a GitHub OAuth token; Pi's Copilot login
 * holds a GitHub App token the endpoint refuses, so this uses the GitHub CLI's.
 *
 * Pi resends every image of the conversation on each request, so each image's URL is kept
 * by content hash: an image is uploaded once and later requests repeat its URL, which keeps
 * the prompt cache. GitHub keeps attachments for about 24 hours, so URLs are reused for 12.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const UPLOAD_URL = "https://uploads.github.com/copilot/chat/attachments";
const URL_LIFETIME_MS = 12 * 60 * 60 * 1000;
const DATA_URL = /^data:(image\/[\w.+-]+);base64,/;

type ImageUrl = { url: string; media_type?: string };

export class Uploader {
	private readonly token = githubCliToken();
	private readonly urls = new Map<string, { url: string; uploadedAt: number }>();
	private failed = false;

	get enabled(): boolean {
		return this.token !== undefined && !this.failed;
	}

	/** Replace each inline image of a Chat Completions payload with its attachment URL. False if an upload failed. */
	async rewrite(payload: { messages: { content: unknown }[] }): Promise<boolean> {
		const images = payload.messages
			.flatMap((message) => (Array.isArray(message.content) ? message.content : []))
			.filter((part) => part.type === "image_url" && DATA_URL.test(part.image_url.url))
			.map((part) => part.image_url as ImageUrl);
		return (await Promise.all(images.map((image) => this.upload(image)))).every(Boolean);
	}

	private async upload(image: ImageUrl): Promise<boolean> {
		const mediaType = DATA_URL.exec(image.url)![1];
		const bytes = Buffer.from(image.url.slice(image.url.indexOf(",") + 1), "base64");
		const hash = createHash("sha256").update(bytes).digest("hex");
		let cached = this.urls.get(hash);
		if (!cached || Date.now() - cached.uploadedAt > URL_LIFETIME_MS) {
			const response = await fetch(`${UPLOAD_URL}?name=image.${mediaType.split("/")[1]}&content_type=${mediaType}`, {
				method: "POST",
				headers: { Authorization: `Bearer ${this.token}`, "Content-Type": "application/octet-stream" },
				body: bytes,
			});
			if (!response.ok) {
				this.failed = true;
				return false;
			}
			cached = { url: ((await response.json()) as { url: string }).url, uploadedAt: Date.now() };
			this.urls.set(hash, cached);
		}
		image.url = cached.url;
		image.media_type = mediaType;
		return true;
	}
}

function githubCliToken(): string | undefined {
	try {
		return execFileSync("gh", ["auth", "token"], { encoding: "utf8" }).trim();
	} catch {
		return undefined;
	}
}
