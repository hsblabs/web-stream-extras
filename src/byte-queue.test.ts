import { describe, expect, it } from "vitest";
import { createByteQueue } from "./byte-queue";
import { readAllBytes, readableFromChunks } from "./index";

describe("ByteQueue", () => {
	it("reads across chunk boundaries without losing order", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1, 2]));
		queue.append(Uint8Array.from([3, 4, 5]));

		expect(queue.read(4)).toEqual(Uint8Array.from([1, 2, 3, 4]));
		expect(queue.byteLength).toBe(1);
		expect(queue.read(1)).toEqual(Uint8Array.from([5]));
	});

	it("returns the original chunk when reading its full length", () => {
		const queue = createByteQueue();
		const chunk = Uint8Array.from([7, 8, 9]);
		queue.append(chunk);

		expect(queue.read(3)).toBe(chunk);
		expect(queue.byteLength).toBe(0);
	});

	it("supports partial reads followed by the remainder", () => {
		const queue = createByteQueue();
		const chunk = Uint8Array.from([1, 2, 3, 4]);
		queue.append(chunk);

		const prefix = queue.read(2);
		expect(prefix).toEqual(Uint8Array.from([1, 2]));
		expect(prefix.buffer).toBe(chunk.buffer);
		expect(prefix.byteOffset).toBe(chunk.byteOffset);
		expect(queue.read(2)).toEqual(Uint8Array.from([3, 4]));
		expect(queue.byteLength).toBe(0);
	});

	it("reads directly into a target across chunk boundaries", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1, 2]));
		queue.append(Uint8Array.from([3, 4, 5]));
		const target = new Uint8Array(4);

		queue.readInto(target);

		expect(target).toEqual(Uint8Array.from([1, 2, 3, 4]));
		expect(queue.byteLength).toBe(1);
		expect(queue.read(1)).toEqual(Uint8Array.from([5]));
	});

	it("rejects readInto targets larger than the buffered payload", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1, 2]));

		expect(() => queue.readInto(new Uint8Array(3))).toThrow();
		expect(queue.read(2)).toEqual(Uint8Array.from([1, 2]));
	});

	it("rejects reads larger than the buffered payload", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1]));

		expect(() => queue.read(2)).toThrow();
	});

	it("finds a byte across chunk boundaries without flattening the queue", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1, 2]));
		queue.append(Uint8Array.from([3, 0, 4]));

		expect(queue.indexOf(0)).toBe(3);
		expect(queue.indexOf(9)).toBe(-1);
	});

	it("discards buffered bytes without allocating a read result", () => {
		const queue = createByteQueue();
		queue.append(Uint8Array.from([1, 2]));
		queue.append(Uint8Array.from([3, 4, 5]));

		queue.discard(3);

		expect(queue.byteLength).toBe(2);
		expect(queue.read(2)).toEqual(Uint8Array.from([4, 5]));
	});

	it("preserves ordering after repeated reads trigger internal compaction", () => {
		const queue = createByteQueue();
		const source = new Uint8Array(96);

		for (let i = 0; i < source.length; i++) {
			source[i] = i;
			queue.append(Uint8Array.from([i]));
		}

		for (let i = 0; i < 64; i++) {
			expect(queue.read(1)).toEqual(Uint8Array.from([i]));
		}

		expect(queue.byteLength).toBe(32);
		expect(queue.read(32)).toEqual(source.slice(64));
		expect(queue.byteLength).toBe(0);
	});

	it("creates and collects byte streams through the shared helpers", async () => {
		const stream = readableFromChunks([
			Uint8Array.from([1, 2]),
			Uint8Array.from([3, 4]),
		]);

		await expect(readAllBytes(stream)).resolves.toEqual(
			Uint8Array.from([1, 2, 3, 4]),
		);
	});
});
