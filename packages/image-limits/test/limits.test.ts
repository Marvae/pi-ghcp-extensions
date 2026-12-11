import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type Message, planImages } from "../limits.ts";

const KB = 1024;
const limits = { maxRequestBytes: 5000 * KB, imageBudgetBytes: 2500 * KB };

const image = (kb: number) => ({ type: "image", data: "A".repeat(kb * KB) });
const toolResult = (id: string, kb: number): Message => ({ role: "toolResult", toolCallId: id, content: [image(kb)] });
const assistant: Message = { role: "assistant", content: [] };

/** The model looked at `count` images of `kb` each, one per step. */
function looked(count: number, kb: number): Message[] {
	return Array.from({ length: count }, (_, i) => [toolResult(`t${i}`, kb), assistant]).flat();
}

describe("planImages", () => {
	it("sends every image while the request is under the limit", () => {
		assert.equal(planImages(looked(16, 100), 0, limits).dropped.size, 0);
	});

	it("past the limit, leaves out the oldest seen images until the rest fit the image budget", () => {
		const plan = planImages(looked(12, 500), 0, limits);
		assert.deepEqual([...plan.dropped], ["0:0", "2:0", "4:0", "6:0", "8:0"]);
		assert.ok(plan.bytesAfter < limits.maxRequestBytes);
	});

	it("never leaves out images the model has not seen", () => {
		const plan = planImages([toolResult("a", 2000), toolResult("b", 2000), toolResult("c", 2000)], 0, limits);
		assert.equal(plan.dropped.size, 0);
		assert.equal(plan.unseenBytes, 6000 * KB);
	});

	it("keeps earlier decisions when the conversation grows", () => {
		const base = looked(12, 500);
		const grown = planImages([...base, toolResult("x", 100), assistant], 0, limits);
		for (const key of planImages(base, 0, limits).dropped) assert.ok(grown.dropped.has(key));
	});
});
