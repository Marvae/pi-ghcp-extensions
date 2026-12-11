/**
 * Image generation and editing through GitHub Copilot's gpt-image-2.5-flare, for Pi.
 * Copilot serves OpenAI's Images API at /v1/images/generations and /v1/images/edits.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const MODEL = "gpt-image-2.5-flare";
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp" };

type TokenDetail = { token_type: string; token_count: number; cost_per_batch: number; batch_size: number };
type ImagesResponse = {
	data: { b64_json: string }[];
	size: string;
	quality: string;
	usage: { input_tokens: number; output_tokens: number };
	copilot_usage: { token_details: TokenDetail[] };
};

async function request(ctx: ExtensionContext, params: Params, signal?: AbortSignal): Promise<ImagesResponse> {
	const model = ctx.modelRegistry.getAll().find((m) => m.provider === "github-copilot");
	if (!model) throw new Error("GitHub Copilot is not set up. Run /login github-copilot.");
	const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
	if (!auth.ok) throw new Error(`GitHub Copilot is not logged in: ${auth.error}`);
	const base = (auth.baseUrl ?? model.baseUrl).replace(/\/+$/, "");
	const headers = { ...auth.headers, Authorization: `Bearer ${auth.apiKey}` };
	const options = { model: MODEL, prompt: params.prompt, size: params.size ?? "auto", quality: params.quality ?? "auto" };

	let response: Response;
	if (params.images?.length) {
		const form = new FormData();
		for (const [key, value] of Object.entries(options)) form.append(key, value);
		for (const path of params.images) {
			const file = resolve(ctx.cwd, path);
			form.append("image[]", new Blob([readFileSync(file)], { type: MIME[extname(file).toLowerCase()] ?? "image/png" }), file);
		}
		response = await fetch(`${base}/v1/images/edits`, { method: "POST", headers, body: form, signal });
	} else {
		response = await fetch(`${base}/v1/images/generations`, {
			method: "POST",
			headers: { ...headers, "Content-Type": "application/json" },
			body: JSON.stringify(options),
			signal,
		});
	}
	if (!response.ok) throw new Error(`Copilot ${MODEL} answered ${response.status}: ${(await response.text()).slice(0, 500)}`);
	return (await response.json()) as ImagesResponse;
}

/** Copilot prices each token type in nano AI units per batch; an AI unit is $0.01. */
function usageOf(body: ImagesResponse) {
	const dollars = (types: string[]) =>
		body.copilot_usage.token_details
			.filter((detail) => types.includes(detail.token_type))
			.reduce((sum, detail) => sum + (detail.token_count * detail.cost_per_batch) / detail.batch_size / 1e11, 0);
	const input = dollars(["input", "image_input"]);
	const output = dollars(["output", "image_output"]);
	return {
		input: body.usage.input_tokens,
		output: body.usage.output_tokens,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: body.usage.input_tokens + body.usage.output_tokens,
		cost: { input, output, cacheRead: 0, cacheWrite: 0, total: input + output },
	};
}

const parameters = Type.Object({
	prompt: Type.String({ description: "What to draw, or what to change in the given images" }),
	images: Type.Optional(
		Type.Array(Type.String(), { description: "Image files to edit or to use as references (PNG, JPEG or WebP)" }),
	),
	path: Type.Optional(Type.String({ description: "Where to save the PNG; defaults to image-<time>.png in the working directory" })),
	size: Type.Optional(Type.Union([Type.Literal("1024x1024"), Type.Literal("1536x1024"), Type.Literal("1024x1536"), Type.Literal("auto")])),
	quality: Type.Optional(Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high"), Type.Literal("auto")])),
});
type Params = { prompt: string; images?: string[]; path?: string; size?: string; quality?: string };

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "generate_image",
		label: "Generate image",
		description: "Generate an image, or edit existing images, with GitHub Copilot's gpt-image-2.5-flare; saves a PNG",
		promptSnippet: "Generate or edit images with GitHub Copilot's gpt-image-2.5-flare",
		promptGuidelines: [
			"Use generate_image to create a picture or to edit one; pass the files to change in images.",
			"Use quality low for drafts; higher quality costs more.",
		],
		parameters,
		async execute(_id, params: Params, signal, _onUpdate, ctx) {
			const body = await request(ctx, params, signal);
			const data = body.data[0].b64_json;
			const path = resolve(ctx.cwd, params.path ?? `image-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
			writeFileSync(path, Buffer.from(data, "base64"));
			return {
				content: [
					{ type: "text", text: `Saved ${path} (${body.size}, ${body.quality} quality).` },
					{ type: "image", data, mimeType: "image/png" },
				],
				details: { path, size: body.size, quality: body.quality },
				usage: usageOf(body),
			};
		},
	});
}
