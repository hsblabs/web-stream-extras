import { describe, expect, it } from "vitest";
import { type Codec, readThrough, type StreamSource } from "./codec";
import { readAllChunks, readableFromChunks } from "./readable";

const identity = <T>(): Codec<T, T> => ({
	transform: (chunk, output) => output.enqueue(chunk),
});

const nextTask = () => new Promise((done) => setTimeout(done, 0));

async function readRest<T>(
	reader: ReadableStreamDefaultReader<T>,
): Promise<T[]> {
	const chunks: T[] = [];
	while (true) {
		const { done, value } = await reader.read();
		if (done) return chunks;
		chunks.push(value);
	}
}

const adapters = {
	readThrough,
	pipeThrough: <I, O>(source: ReadableStream<I>, codec: Codec<I, O>) =>
		source.pipeThrough(new TransformStream<I, O>(codec)),
};

describe.each(Object.entries(adapters))("codec run by %s", (_, run) => {
	it("cancels the input with the reason and unlocks it", async () => {
		let canceledWith: unknown;
		const input = new ReadableStream<number>({
			pull: (controller) => controller.enqueue(1),
			cancel(reason) {
				canceledWith = reason;
			},
		});
		const reader = run(input, identity()).getReader();
		const reason = new Error("stop");

		await reader.read();
		await reader.cancel(reason);
		await nextTask();

		expect(canceledWith).toBe(reason);
		expect(input.locked).toBe(false);
	});

	it("cancels an input that never produces a chunk", async () => {
		let canceled = false;
		const input = new ReadableStream<number>({
			cancel() {
				canceled = true;
			},
		});
		const reader = run(input, identity()).getReader();
		const pending = reader.read();

		await reader.cancel();
		await nextTask();

		expect(canceled).toBe(true);
		await expect(pending).resolves.toEqual({ done: true, value: undefined });
	});

	it("reports input errors and unlocks the input", async () => {
		const failure = new Error("input failed");
		const input = new ReadableStream<number>({
			pull: () => Promise.reject(failure),
		});

		await expect(readAllChunks(run(input, identity()))).rejects.toBe(failure);
		await nextTask();

		expect(input.locked).toBe(false);
	});

	it.each(["transform", "flush"] as const)(
		"reports errors thrown by %s",
		async (method) => {
			const failure = new Error("codec failed");
			const fail = () => {
				throw failure;
			};
			const codec: Codec<number, number> = { ...identity(), [method]: fail };
			let canceledWith: unknown;
			const input = new ReadableStream<number>({
				start(controller) {
					controller.enqueue(1);
					if (method === "flush") controller.close();
				},
				cancel(reason) {
					canceledWith = reason;
				},
			});

			await expect(readAllChunks(run(input, codec))).rejects.toBe(failure);
			await nextTask();

			expect(canceledWith).toBe(method === "transform" ? failure : undefined);
			expect(input.locked).toBe(false);
		},
	);

	it("reports errors raised while the input is idle", async () => {
		const failure = new Error("job failed");
		let canceledWith: unknown;
		const input = new ReadableStream<number>({
			start: (controller) => controller.enqueue(1),
			cancel(reason) {
				canceledWith = reason;
			},
		});
		const output = run<number, number>(input, {
			transform(_, sink) {
				setTimeout(() => sink.error(failure), 1);
			},
		});

		await expect(readAllChunks(output)).rejects.toBe(failure);
		await nextTask();

		expect(canceledWith).toBe(failure);
	});

	it("delivers output that is produced while the input is idle", async () => {
		const input = new ReadableStream<number>({
			start: (controller) => controller.enqueue(1),
		});
		const reader = run<number, string>(input, {
			transform(_, sink) {
				setTimeout(() => sink.enqueue("late"), 1);
			},
		}).getReader();

		await expect(reader.read()).resolves.toEqual({
			done: false,
			value: "late",
		});
		await reader.cancel();
	});

	it("emits everything a chunk and the end of the input produce", async () => {
		const output = run<number, number>(readableFromChunks([0, 3, 0, 2]), {
			start: (sink) => sink.enqueue(-1),
			async transform(count, sink) {
				await nextTask();
				for (let i = 0; i < count; i++) sink.enqueue(i);
			},
			async flush(sink) {
				await nextTask();
				sink.enqueue(99);
			},
		});

		await expect(readAllChunks(output)).resolves.toEqual([
			-1, 0, 1, 2, 0, 1, 99,
		]);
	});

	it("reports the end of the input without another read", async () => {
		const reader = run(readableFromChunks([1]), identity()).getReader();
		await reader.read();
		await expect(reader.closed).resolves.toBeUndefined();

		const empty = run(readableFromChunks([]), identity()).getReader();
		await expect(empty.closed).resolves.toBeUndefined();
	});

	it("flushes once when the input ends while a chunk is transformed", async () => {
		let flushes = 0;
		const output = run<number, number>(readableFromChunks([1]), {
			async transform(chunk, sink) {
				sink.enqueue(chunk);
				await nextTask();
			},
			async flush(sink) {
				await nextTask();
				sink.enqueue(++flushes);
			},
		});
		const reader = output.getReader();

		await expect(reader.read()).resolves.toMatchObject({ value: 1 });
		await expect(readRest(reader)).resolves.toEqual([1]);
		expect(flushes).toBe(1);
	});

	it("reports input errors while nobody is reading", async () => {
		const failure = new Error("connection lost");
		let fail = () => {};
		const input = new ReadableStream<number>({
			start(controller) {
				controller.enqueue(1);
				fail = () => controller.error(failure);
			},
		});
		const reader = run(input, identity()).getReader();
		await reader.read();
		fail();

		await expect(reader.closed).rejects.toBe(failure);
	});

	it("does not wait for the input to finish canceling", async () => {
		const input = new ReadableStream<number>({
			pull: (controller) => controller.enqueue(1),
			cancel: () => new Promise(() => {}),
		});
		const reader = run(input, identity()).getReader();
		await reader.read();

		await expect(reader.cancel()).resolves.toBeUndefined();
	});

	it("rejects a locked input", () => {
		const input = readableFromChunks(1);
		input.getReader();

		expect(() => run(input, identity())).toThrow(TypeError);
	});
});

describe("readThrough", () => {
	it("reports the end of an iterable without another read", async () => {
		const reader = readThrough([1], identity<number>()).getReader();

		await reader.read();

		await expect(reader.closed).resolves.toBeUndefined();
	});

	it("cancels while a generator is idle", async () => {
		async function* input() {
			yield 1;
			await new Promise(() => {});
		}
		const reader = readThrough(input(), identity<number>()).getReader();
		await reader.read();
		void reader.read();

		await expect(reader.cancel()).resolves.toBeUndefined();
	});

	it("passes the cancel reason to generators", async () => {
		const reason = new Error("stop");
		let caught: unknown;
		function* input() {
			try {
				while (true) yield 1;
			} catch (error) {
				caught = error;
			}
		}
		const reader = readThrough(input(), identity<number>()).getReader();
		await reader.read();
		await reader.cancel(reason);

		expect(caught).toBe(reason);
	});

	it("reads one chunk ahead of the output", async () => {
		let pulls = 0;
		const input = new ReadableStream<number>(
			{
				pull(controller) {
					controller.enqueue(++pulls);
				},
			},
			{ highWaterMark: 0 },
		);
		const reader = readThrough(input, identity()).getReader();

		await nextTask();
		expect(pulls).toBe(1);

		await reader.read();
		await nextTask();
		expect(pulls).toBe(2);
	});

	it("does not recurse over chunks that produce no output", async () => {
		const chunks = new Array<number>(200_000).fill(0);
		const codec: Codec<number, number> = {
			transform(chunk, output) {
				if (chunk === 1) output.enqueue(chunk);
			},
		};

		for (const input of [[...chunks, 1], readableFromChunks([...chunks, 1])]) {
			await expect(readAllChunks(readThrough(input, codec))).resolves.toEqual([
				1,
			]);
		}
	});

	it("resolves promises held by sync iterables", async () => {
		const input = [
			Promise.resolve(1),
			2,
			// biome-ignore lint/suspicious/noThenProperty: a lazy query, for example
			{ then: (resolve: (value: number) => void) => resolve(3) },
		] as unknown as Iterable<number>;

		await expect(
			readAllChunks(readThrough(input, identity())),
		).resolves.toEqual([1, 2, 3]);
	});

	it("closes iterators when the codec fails but not when they fail", async () => {
		const failure = new Error("failed");
		for (const failing of ["codec", "iterator"]) {
			let returned = 0;
			const input: StreamSource<number> = {
				[Symbol.iterator]: () => ({
					next() {
						if (failing === "iterator") throw failure;
						return { done: false, value: 1 };
					},
					return() {
						returned++;
						return { done: true, value: undefined };
					},
				}),
			};
			const output = readThrough<number, number>(input, {
				transform() {
					throw failure;
				},
			});

			await expect(readAllChunks(output)).rejects.toBe(failure);
			expect(returned).toBe(failing === "codec" ? 1 : 0);
		}
	});

	it("runs generator cleanup when a pending read is canceled", async () => {
		const events: string[] = [];
		async function* input() {
			try {
				yield 1;
				await nextTask();
				yield 2;
			} finally {
				events.push("closed");
			}
		}
		const reader = readThrough(input(), identity<number>()).getReader();

		await reader.read();
		const pending = reader.read();
		await reader.cancel();

		await expect(pending).resolves.toEqual({ done: true, value: undefined });
		await new Promise((done) => setTimeout(done, 5));
		expect(events).toEqual(["closed"]);
	});
});
