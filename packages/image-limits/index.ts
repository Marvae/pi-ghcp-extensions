/**
 * Keeps GitHub Copilot sessions with many images going past Copilot's 5 MiB request limit.
 * With the GitHub CLI logged in, Gemini's images are sent as uploaded attachments (upload.ts).
 * Otherwise, when Copilot answers 413, the oldest images the model has already seen are
 * replaced with a note (a context_edit, so /tree can undo it) until the rest fit 2.5 MiB,
 * VS Code's image budget, and Pi retries instead of compacting, which keeps recent images.
 */
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Uploader } from "./upload.ts";

const IMAGE_BUDGET = 2.5 * 1024 * 1024;

type Block = { type: string; text?: string; data?: string; id?: string; arguments?: { path?: string } };
type Message = { role: string; content?: unknown; toolCallId?: string };

export default function (pi: ExtensionAPI) {
	const uploader = new Uploader();
	let tooLarge = false;

	pi.on("before_provider_request", async (event, ctx) => {
		if (ctx.model?.provider !== "github-copilot" || ctx.model.api !== "openai-completions" || !uploader.enabled) return;
		const payload = event.payload as { messages: { content: unknown }[] };
		if (!(await uploader.rewrite(payload))) ctx.ui.notify("Uploading an image to GitHub Copilot failed; sending images inline.", "warning");
		return payload;
	});

	pi.on("after_provider_response", (event, ctx) => {
		if (event.status === 413 && ctx.model?.provider === "github-copilot") tooLarge = true;
	});

	pi.on("session_before_compact", (event) => {
		if (event.reason === "overflow" && tooLarge) return { cancel: true };
	});

	// An aborted run skips agent_before_settle.
	pi.on("agent_settled", () => {
		tooLarge = false;
	});

	pi.on("agent_before_settle", (event, ctx) => {
		if (!tooLarge) return;
		tooLarge = false;
		const paths = new Map<string, string>();
		const images: { id: string; bytes: number; seen: boolean; message: Message }[] = [];
		for (const entry of ctx.sessionManager.buildSessionProjection().entries) {
			for (const message of entry.messages as Message[]) {
				const blocks = Array.isArray(message.content) ? (message.content as Block[]) : [];
				if (message.role === "assistant") {
					for (const image of images) image.seen = true;
					for (const block of blocks) if (block.type === "toolCall" && block.arguments?.path) paths.set(block.id!, block.arguments.path);
				}
				const bytes = blocks.reduce((sum, block) => sum + (block.type === "image" ? block.data!.length : 0), 0);
				if (bytes) images.push({ id: entry.sourceEntry.id, bytes, seen: false, message });
			}
		}

		let total = images.reduce((sum, image) => sum + image.bytes, 0);
		const edits = [];
		for (const image of images) {
			if (total <= IMAGE_BUDGET) break;
			if (!image.seen) continue;
			total -= image.bytes;
			const path = image.message.toolCallId && paths.get(image.message.toolCallId);
			const text = (image.message.content as Block[]).filter((block) => block.type === "text").map((block) => block.text);
			text.push(`[Image removed to stay under GitHub Copilot's 5 MiB request limit. You saw it earlier.${path ? ` Read ${path} again if you need it.` : ""}]`);
			edits.push({ type: "context_edit" as const, targetId: image.id, replacement: { content: [{ type: "text" as const, text: text.join("\n") }] } });
		}
		if (!edits.length) {
			ctx.ui.notify("GitHub Copilot rejected the request as over 5 MiB, and its images are new. Send fewer or smaller images.", "warning");
			return;
		}
		ctx.ui.notify(`Replaced ${edits.length} older image(s) to stay under GitHub Copilot's 5 MiB limit; /tree can undo it.`, "info");
		return { entries: [...event.entries, ...edits], continue: true };
	});
}
