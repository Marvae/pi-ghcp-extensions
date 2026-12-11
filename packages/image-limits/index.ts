/**
 * Keeps GitHub Copilot requests under Copilot's 5 MiB body limit. When the GitHub CLI is
 * logged in, Gemini's images are uploaded as attachments and sent as URLs (upload.ts).
 * Otherwise nothing changes below the limit; past it, the oldest images the model has
 * already seen are left out of the request (the session keeps them) until the rest fit
 * 2.5 MiB, VS Code's image budget.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ExtensionAPI, type ExtensionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { applyPlan, type Limits, type Message, planImages } from "./limits.ts";
import { Uploader } from "./upload.ts";

const MiB = 1024 * 1024;
const CONFIG = join(getAgentDir(), "ghcp-image-limits.json");
const DEFAULTS: Limits = { maxRequestBytes: 5 * MiB, imageBudgetBytes: 2.5 * MiB };

const mib = (bytes: number) => `${(bytes / MiB).toFixed(1)} MiB`;
const isCopilot = (ctx: ExtensionContext) => ctx.model?.provider === "github-copilot";
// Copilot's Chat Completions models (Gemini) take attachment URLs; others keep inline images.
const takesUploads = (ctx: ExtensionContext) => isCopilot(ctx) && ctx.model?.api === "openai-completions";

/** The `path` argument of each tool call by call id, so a note can name the file to read again. */
function toolCallPaths(messages: readonly Message[]): Map<string, string> {
	const paths = new Map<string, string>();
	for (const message of messages) {
		if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
		for (const block of message.content as { type: string; id: string; arguments?: { path?: string } }[]) {
			if (block.type === "toolCall" && block.arguments?.path) paths.set(block.id, block.arguments.path);
		}
	}
	return paths;
}

export default function (pi: ExtensionAPI) {
	let limits = DEFAULTS;
	let lastEstimate = 0;
	let reported = 0;
	let uploader: Uploader;

	pi.on("session_start", () => {
		uploader = new Uploader();
		limits = existsSync(CONFIG) ? { ...DEFAULTS, ...JSON.parse(readFileSync(CONFIG, "utf8")) } : DEFAULTS;
		reported = 0;
	});

	// The estimate let an oversized request through: trim below it for the rest of the session.
	pi.on("after_provider_response", (event, ctx) => {
		if (isCopilot(ctx) && event.status === 413 && lastEstimate > 0) {
			limits = { ...limits, maxRequestBytes: Math.min(limits.maxRequestBytes, lastEstimate - 0.25 * MiB) };
		}
	});

	pi.on("before_provider_request", async (event, ctx) => {
		if (!takesUploads(ctx) || !uploader.enabled) return;
		const payload = event.payload as { messages?: { content?: unknown }[] };
		if (!(await uploader.rewrite(payload))) {
			ctx.ui.notify("Uploading an image to GitHub Copilot failed; sending images inline from now on.", "warning");
		}
		return payload;
	});

	pi.on("message_end", (event, ctx) => {
		const message = event.message as { role: string; errorMessage?: string };
		if (message.role !== "assistant" || !/vision_attachment_not_accessible|failed to inline attachments/.test(message.errorMessage ?? "")) return;
		uploader.reset();
		ctx.ui.notify("GitHub Copilot could not read an uploaded image; images go inline from now on. Send your message again.", "warning");
	});

	pi.on("context", (event, ctx) => {
		if (!isCopilot(ctx) || (takesUploads(ctx) && uploader.enabled)) return;
		const messages = event.messages as Message[];
		const active = new Set(pi.getActiveTools());
		const tools = pi.getAllTools().filter((tool) => active.has(tool.name));
		const overhead =
			ctx.getSystemPrompt().length +
			JSON.stringify(tools.map(({ name, description, parameters }) => ({ name, description, parameters }))).length;
		const plan = planImages(messages, overhead, limits);
		lastEstimate = plan.bytesAfter;

		if (plan.bytesAfter > limits.maxRequestBytes) {
			ctx.ui.notify(
				`This request is about ${mib(plan.bytesAfter)}, over GitHub Copilot's 5 MiB limit, and ${mib(plan.unseenBytes)} ` +
					"of it are images the model has not seen yet. Send fewer or smaller images, or turn on Block images in /settings.",
				"warning",
			);
		}
		if (plan.dropped.size === 0) return;
		if (plan.dropped.size > reported) {
			ctx.ui.notify(
				`Left ${plan.dropped.size} older image(s) out of the request for GitHub Copilot's 5 MiB limit ` +
					`(${mib(plan.bytesBefore)} → ${mib(plan.bytesAfter)}). The session keeps them.`,
				"info",
			);
		}
		reported = plan.dropped.size;

		const paths = toolCallPaths(messages);
		const note = (message: Message) => {
			const path = message.toolCallId && paths.get(message.toolCallId);
			return (
				"[Image left out of this request to stay under GitHub Copilot's 5 MiB limit. " +
				`You saw it in an earlier step, so what you said about it then still holds.${path ? ` Read ${path} again if you need it.` : ""}]`
			);
		};
		return { messages: applyPlan(messages, plan, note) as typeof event.messages };
	});
}
