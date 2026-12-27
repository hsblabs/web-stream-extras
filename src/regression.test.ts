import { describe, expect, it } from "vitest";
import {
	binaryToString,
	createByteQueue,
	createCOBSEncoderStream,
	createPNGTextChunkWriter,
	DecryptionStream,
	decodeBase64Stream,
	decodeTextStream,
	EncryptionStream,
	encodeCOBSFrame,
	encodeTextStream,
	encryptStream,
	extractPNGTextChunk,
	joinLinesStream,
	parseJSONLStream,
	randomBytes,
	readAllBytes,
	readAllChunks,
	readableFromChunks,
	readCOBS,
	splitLinesStream,
	streamPNGTextChunk,
	stringifyJSONLStream,
	stringToBinary,
	TextEncodeStream,
} from "./index";

const MINIMAL_PNG = Uint8Array.from(
	atob(
		"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	),
	(char) => char.charCodeAt(0),
);

describe("large chunk counts", () => {
	it("collects more chunks than a call can take arguments", async () => {
		const chunks = new Array<Uint8Array>(200_000).fill(Uint8Array.of(1));

		await expect(
			readAllBytes(readableFromChunks(chunks)),
		).resolves.toHaveLength(200_000);
	});

	it("extracts payloads that were written in many small pieces", async () => {
		const writer = createPNGTextChunkWriter(readableFromChunks(MINIMAL_PNG));
		const payload = new Array<Uint8Array>(150_000).fill(Uint8Array.of(7));
		const [png] = await Promise.all([
			readAllBytes(writer.readable),
			readableFromChunks(payload).pipeTo(writer.writable),
		]);

		await expect(
			readAllBytes(extractPNGTextChunk(readableFromChunks(png))),
		).resolves.toHaveLength(150_000);
	}, 20_000);
});

describe("quadratic buffering", () => {
	it("splits one long line that arrives in tiny chunks", async () => {
		const chunks = new Array<string>(60_000).fill("0123456789");
		const startedAt = performance.now();

		const lines = await readAllChunks(
			splitLinesStream(readableFromChunks(chunks)),
		);

		expect(lines).toEqual(["0123456789".repeat(60_000)]);
		expect(performance.now() - startedAt).toBeLessThan(2_000);
	}, 60_000);

	it("decodes one long COBS frame that arrives in tiny chunks", async () => {
		const frame = new Uint8Array(30_000).fill(1);
		const encoded = Uint8Array.of(...encodeCOBSFrame(frame), 0);
		const chunks = Array.from(encoded, (byte) => Uint8Array.of(byte));
		const startedAt = performance.now();

		const [decoded] = await readAllChunks(readCOBS(readableFromChunks(chunks)));

		expect(decoded).toEqual(frame);
		expect(performance.now() - startedAt).toBeLessThan(2_000);
	}, 60_000);
});

describe("text", () => {
	it("encodes surrogate pairs split between chunks", async () => {
		for (const chunks of [
			["a\ud83c", "\udf0db"],
			["a", "\ud83c", "\udf0d", "b"],
			["a\ud83c", "", "\udf0db"],
		]) {
			const bytes = await readAllBytes(
				readableFromChunks(chunks).pipeThrough(new TextEncodeStream()),
			);
			expect(binaryToString(bytes)).toBe("a🌍b");
		}
	});

	it("replaces surrogates that never get paired", async () => {
		const bytes = await readAllBytes(encodeTextStream(["\ud83c", "x\ud83c"]));

		expect(binaryToString(bytes)).toBe("\ufffdx\ufffd");
	});

	it("keeps decoder state across string chunks", async () => {
		const decode = (...chunks: (string | Uint8Array)[]) =>
			readAllChunks(decodeTextStream(readableFromChunks(chunks)));

		await expect(
			decode(Uint8Array.of(0xe3, 0x81), "", Uint8Array.of(0x82)),
		).resolves.toEqual(["", "あ"]);
		await expect(
			decode(Uint8Array.of(0x61), "b", Uint8Array.of(0xef, 0xbb, 0xbf, 0x63)),
		).resolves.toEqual(["a", "b", "\ufeffc"]);
	});

	it("keeps empty chunks, which may be messages", async () => {
		await expect(
			readAllChunks(encodeTextStream(["a", "", "b"])),
		).resolves.toHaveLength(3);
	});

	it("accepts a plain string as an iterable of characters", async () => {
		await expect(readAllBytes(encodeTextStream("aあ"))).resolves.toEqual(
			stringToBinary("aあ"),
		);
	});

	it("does not count a CR split from its LF against maxLineChars", async () => {
		await expect(
			readAllChunks(
				splitLinesStream(readableFromChunks(["abcd\r", "\nef"]), {
					maxLineChars: 4,
				}),
			),
		).resolves.toEqual(["abcd", "ef"]);
		await expect(
			readAllChunks(
				parseJSONLStream(readableFromChunks(["1234\r", "\n5"]), {
					maxLineChars: 4,
				}),
			),
		).resolves.toEqual([1234, 5]);
	});

	it("rejects a maxLineChars that would silently disable the limit", () => {
		for (const maxLineChars of [Number.NaN, -1]) {
			expect(() =>
				splitLinesStream(readableFromChunks("a"), { maxLineChars }),
			).toThrow(RangeError);
			expect(() =>
				parseJSONLStream(readableFromChunks("1"), { maxLineChars }),
			).toThrow(RangeError);
		}
	});
});

describe("iterable inputs", () => {
	it("closes sync generators when the output is canceled", async () => {
		let closed = false;
		function* lines() {
			try {
				yield "a";
				yield "b";
			} finally {
				closed = true;
			}
		}
		const reader = joinLinesStream(lines()).getReader();

		await reader.read();
		await reader.cancel();

		expect(closed).toBe(true);
	});

	it("closes iterators that implement return() but not throw()", async () => {
		let closed = false;
		const input: AsyncIterable<number> = {
			[Symbol.asyncIterator]: () => ({
				next: async () => ({ done: false, value: 1 }),
				return: async () => {
					closed = true;
					return { done: true, value: undefined };
				},
			}),
		};
		const reader = stringifyJSONLStream(input).getReader();

		await reader.read();
		await reader.cancel();

		expect(closed).toBe(true);
	});
});

describe("bytes", () => {
	it("generates more random bytes than one Web Crypto call allows", () => {
		const bytes = randomBytes(65_536 * 2 + 1);

		expect(bytes).toHaveLength(131_073);
		expect(bytes.subarray(65_536).some((byte) => byte !== 0)).toBe(true);
	});

	it("rejects ByteQueue lengths that would corrupt its size", () => {
		for (const length of [Number.NaN, 0.5]) {
			const queue = createByteQueue();
			queue.append(Uint8Array.of(1, 2));

			expect(() => queue.discard(length)).toThrow();
			expect(() => queue.read(length)).toThrow();
			expect(queue.byteLength).toBe(2);
		}
	});
});

describe("encryption", () => {
	it("is not affected by wiping the key after construction", async () => {
		const encKey = randomBytes(32);
		const encrypted = await readAllBytes(
			encryptStream(encKey, readableFromChunks(stringToBinary("secret"))),
		);
		const decryption = new DecryptionStream(encKey);
		encKey.fill(0);

		const decrypted = await readAllBytes(
			readableFromChunks(encrypted).pipeThrough(decryption),
		);

		expect(binaryToString(decrypted)).toBe("secret");
	});
});

describe("encryption input", () => {
	it("rejects keys that are not bytes instead of using an empty key", () => {
		const view = new DataView(new ArrayBuffer(32));
		for (const encKey of [undefined, null, "secret", view]) {
			const key = encKey as unknown as Uint8Array;
			expect(() => new EncryptionStream(key)).toThrow(TypeError);
			expect(() => new DecryptionStream(key)).toThrow(TypeError);
		}
	});
});

describe("inputs that are written before the output is read", () => {
	const encrypt = (input: ReadableStream<Uint8Array>) =>
		encryptStream(new Uint8Array(32), input);

	it.each([
		["encryptStream", encrypt, 1],
		["extractPNGTextChunk", extractPNGTextChunk, 2],
		["streamPNGTextChunk", streamPNGTextChunk, 2],
	] as const)("%s", async (_, convert, writes) => {
		const png = createPNGTextChunkWriter(readableFromChunks(MINIMAL_PNG));
		await readableFromChunks(Uint8Array.of(1, 2, 3)).pipeTo(png.writable);
		const data = await readAllBytes(png.readable);

		const { readable, writable } = new TransformStream<
			Uint8Array,
			Uint8Array
		>();
		const output = convert(readable);
		const writer = writable.getWriter();
		const size = Math.ceil(data.length / writes);
		for (let start = 0; start < data.length; start += size) {
			await writer.write(data.subarray(start, start + size));
		}
		await writer.close();

		expect((await readAllBytes(output)).length).toBeGreaterThan(0);
	});
});

describe("png writer", () => {
	it("fails whenever a write meets an invalid source", async () => {
		const invalid = MINIMAL_PNG.slice();
		invalid[20] = 0xff;
		for (let delay = 0; delay < 60; delay++) {
			const { readable, writable } = createPNGTextChunkWriter(
				readableFromChunks(invalid),
			);
			const output = readAllBytes(readable).catch((error) => error);
			for (let i = 0; i < delay; i++) await undefined;
			const write = writable
				.getWriter()
				.write(Uint8Array.of(1))
				.catch((error) => error);

			// An endless microtask loop would hang the whole process here.
			expect(await write).toBe(await output);
			expect(await output).toMatchObject({ message: "PNG chunk CRC mismatch" });
		}
	});

	it("embeds the bytes passed to write() even if the buffer is reused", async () => {
		const { readable, writable } = createPNGTextChunkWriter(
			readableFromChunks(MINIMAL_PNG),
		);
		const writer = writable.getWriter();
		const buffer = Uint8Array.of(1, 2, 3);
		const write = writer.write(buffer);
		await Promise.resolve();
		buffer.fill(9);
		await write;
		await writer.close();

		await expect(readAllBytes(extractPNGTextChunk(readable))).resolves.toEqual(
			Uint8Array.of(1, 2, 3),
		);
	});

	it("cancels an idle payload source as soon as the output is canceled", async () => {
		const reason = new Error("client went away");
		const writer = createPNGTextChunkWriter(readableFromChunks(MINIMAL_PNG));
		let canceledWith: unknown;
		const idlePayload = new ReadableStream<Uint8Array>({
			cancel(value) {
				canceledWith = value;
			},
		});
		const piping = idlePayload.pipeTo(writer.writable).catch(() => {});

		await writer.readable.cancel(reason);
		await Promise.race([piping, new Promise((done) => setTimeout(done, 50))]);

		expect(canceledWith).toBe(reason);
	});

	it("aborts while the source png is stalled", async () => {
		const reason = new Error("stop");
		let canceledWith: unknown;
		const stalled = new ReadableStream<Uint8Array>({
			cancel(value) {
				canceledWith = value;
			},
		});
		const { writable, readable } = createPNGTextChunkWriter(stalled);
		const writer = writable.getWriter();
		const write = writer.write(Uint8Array.of(1));
		const output = readAllBytes(readable);

		await Promise.all([
			expect(writer.abort(reason)).resolves.toBeUndefined(),
			expect(write).rejects.toBe(reason),
			expect(output).rejects.toBe(reason),
		]);
		expect(canceledWith).toBe(reason);
	});
});

describe("base64", () => {
	it("rejects padding after a complete padded group", async () => {
		for (const chunks of [["gA=="], ["AAA=="], ["AA==="], ["AAA=", "="]]) {
			const decoded = readAllBytes(
				decodeBase64Stream(readableFromChunks(chunks)),
			);
			if (chunks[0] === "gA==") {
				await expect(decoded).resolves.toEqual(Uint8Array.of(0x80));
			} else {
				await expect(decoded).rejects.toThrow(SyntaxError);
			}
		}
	});
});

it("keeps COBS frames delimited", async () => {
	const encoded = await readAllBytes(
		readableFromChunks([Uint8Array.of(0), Uint8Array.of(1)]).pipeThrough(
			createCOBSEncoderStream(),
		),
	);

	expect(encoded).toEqual(Uint8Array.of(1, 1, 0, 2, 1, 0));
});
