/**
 * Which images to leave out of a request so it stays under a byte limit. Only images an
 * assistant message has followed (the model has seen them) are left out, oldest first.
 * Each decision depends only on the conversation before it, so an image left out once
 * stays out and the prompt-cache prefix only changes when a new batch goes.
 */

export interface Message {
	role: string;
	content?: unknown;
	toolCallId?: string;
}

type Block = { type: string; data?: string };

export interface Limits {
	/** Estimated request size that triggers a trim. */
	maxRequestBytes: number;
	/** Image bytes a trim brings the request down to. */
	imageBudgetBytes: number;
}

export interface Plan {
	/** `messageIndex:blockIndex` of each image to leave out. */
	dropped: Set<string>;
	bytesBefore: number;
	bytesAfter: number;
	/** Image bytes the model has not seen yet. */
	unseenBytes: number;
}

const PLACEHOLDER_BYTES = 300;

export function planImages(messages: readonly Message[], overheadBytes: number, limits: Limits): Plan {
	const images: { key: string; bytes: number; seen: boolean; dropped: boolean }[] = [];
	let bytes = overheadBytes;
	let before = overheadBytes;
	let imageBytes = 0;

	messages.forEach((message, index) => {
		if (message.role === "assistant") for (const image of images) image.seen = true;
		const size = JSON.stringify(message).length;
		bytes += size;
		before += size;
		blocksOf(message).forEach((block, blockIndex) => {
			if (block.type !== "image" || !block.data) return;
			images.push({ key: `${index}:${blockIndex}`, bytes: block.data.length, seen: false, dropped: false });
			imageBytes += block.data.length;
		});
		if (bytes <= limits.maxRequestBytes) return;
		for (const image of images) {
			if (imageBytes <= limits.imageBudgetBytes) break;
			if (!image.seen || image.dropped) continue;
			image.dropped = true;
			bytes -= image.bytes - PLACEHOLDER_BYTES;
			imageBytes -= image.bytes;
		}
	});

	return {
		dropped: new Set(images.filter((image) => image.dropped).map((image) => image.key)),
		bytesBefore: before,
		bytesAfter: bytes,
		unseenBytes: images.filter((image) => !image.seen).reduce((sum, image) => sum + image.bytes, 0),
	};
}

/** The messages with each planned image replaced by `note(message)`. */
export function applyPlan(messages: readonly Message[], plan: Plan, note: (message: Message) => string): Message[] {
	return messages.map((message, index) => {
		const blocks = blocksOf(message);
		if (!blocks.some((_, blockIndex) => plan.dropped.has(`${index}:${blockIndex}`))) return message;
		return {
			...message,
			content: blocks.map((block, blockIndex) =>
				plan.dropped.has(`${index}:${blockIndex}`) ? { type: "text", text: note(message) } : block,
			),
		};
	});
}

function blocksOf(message: Message): Block[] {
	return Array.isArray(message.content) ? (message.content as Block[]) : [];
}
