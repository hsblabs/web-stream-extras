import { afterEach, describe, expect, it, vi } from "vitest";
import {
	Base64DecodeStream,
	Base64EncodeStream,
	createByteQueue,
	createCOBSDecoderStream,
	createCOBSEncoderStream,
	createPNGTextChunkWriter,
	decodeBase64UrlStream,
	decodeTextStream,
	decryptStream,
	encodeBase64UrlStream,
	encryptStream,
	extractPNGTextChunk,
	parseJSONLStream,
	readAllBytes,
	readAllChunks,
	readableFromChunks,
	readCOBS,
	splitLinesStream,
	streamPNGTextChunk,
	stringifyJSONLStream,
	stringToBinary,
} from "./index";
import { createChunk, PNG_SIGNATURE } from "./png/test-helpers";

/** Runs `check` with reproducible random values; the seed names the failure. */
async function forSeeds(
	count: number,
	check: (random: ReturnType<typeof createRandom>) => Promise<void> | void,
): Promise<void> {
	for (let seed = 1; seed <= count; seed++) {
		try {
			await check(createRandom(seed));
		} catch (cause) {
			throw new Error(`Failed with seed ${seed}`, { cause });
		}
	}
}

function createRandom(seed: number) {
	let state = Math.imul(seed, 0x9e37_79b9) >>> 0;
	const below = (limit: number): number => {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		return Math.floor((state / 2 ** 32) * limit);
	};
	const pick = <T>(values: readonly T[]): T =>
		values[below(values.length)] as T;
	const bytes = (length: number, zeroRate = 4): Uint8Array =>
		Uint8Array.from({ length }, () =>
			below(zeroRate) === 0 ? 0 : 1 + below(255),
		);
	/** Splits into pieces that may be empty. */
	const split = <T extends Uint8Array | string>(data: T, max: number): T[] => {
		const parts: T[] = [];
		for (let start = 0; start < data.length; ) {
			const end = start + below(max + 1);
			parts.push(data.slice(start, end) as T);
			start = end;
		}
		return parts;
	};
	return { below, bytes, pick, split };
}

const MINIMAL_PNG = Uint8Array.from([
	...PNG_SIGNATURE,
	...createChunk("IHDR", new Uint8Array(13)),
	...createChunk("IDAT", new Uint8Array(5)),
	...createChunk("IEND", new Uint8Array(0)),
]);

describe("chunk boundaries do not change the result", () => {
	it("text lines", () =>
		forSeeds(300, async ({ below, pick, split }) => {
			const text = Array.from({ length: below(30) }, () =>
				pick(["a", "\n", "\r\n", "\r", "é", "🌍", ""]),
			).join("");
			const expected = text.split("\n");
			const last = expected.pop();
			const lines = expected.map((line) => line.replace(/\r$/, ""));
			if (last) lines.push(last);

			const input = split(stringToBinary(text), 5);
			await expect(
				readAllChunks(splitLinesStream(readableFromChunks(input))),
			).resolves.toEqual(lines);
			const decoded = await readAllChunks(
				decodeTextStream(readableFromChunks(input)),
			);
			expect(decoded.join("")).toBe(text);
		}));

	it("JSON lines", () =>
		forSeeds(200, async ({ below, pick, split }) => {
			const values = Array.from({ length: below(8) }, () =>
				pick([null, 1.5, "é\n🌍", [], { a: [1, { b: "" }] }]),
			);
			const text = (await readAllChunks(stringifyJSONLStream(values))).join("");

			await expect(
				readAllChunks(
					parseJSONLStream(readableFromChunks(split(stringToBinary(text), 7))),
				),
			).resolves.toEqual(values);
		}));

	it("COBS frames", () =>
		forSeeds(200, async ({ below, bytes, pick, split }) => {
			const frames = Array.from({ length: below(5) }, () =>
				bytes(
					pick([0, 1, 9, 253, 254, 255, 508, 509, 1000]),
					pick([3, 300, 9999]),
				),
			);
			const encoded = await readAllBytes(
				readableFromChunks(frames).pipeThrough(createCOBSEncoderStream()),
			);
			expect(encoded.filter((byte) => byte === 0)).toHaveLength(frames.length);

			const input = split(encoded, 400);
			await expect(
				readAllChunks(readCOBS(readableFromChunks(input))),
			).resolves.toEqual(frames);
			await expect(
				readAllChunks(
					readableFromChunks(input).pipeThrough(createCOBSDecoderStream()),
				),
			).resolves.toEqual(frames);
		}));

	it("encrypted records", () =>
		forSeeds(60, async ({ below, bytes, split }) => {
			const encKey = bytes(32);
			const plaintext = bytes(below(400));
			const options = { recordSize: 18 + below(80), salt: bytes(16) };
			const encrypt = (chunks: Uint8Array[], maxInFlightRecords: number) =>
				readAllBytes(
					encryptStream(encKey, readableFromChunks(chunks), {
						...options,
						maxInFlightRecords,
					}),
				);

			const encrypted = await encrypt([plaintext], 1);
			await expect(
				encrypt(split(plaintext, 90), 1 + below(5)),
			).resolves.toEqual(encrypted);
			await expect(
				readAllBytes(
					decryptStream(encKey, readableFromChunks(split(encrypted, 90)), {
						maxInFlightRecords: 1 + below(5),
					}),
				),
			).resolves.toEqual(plaintext);
		}));

	it("PNG payloads", () =>
		forSeeds(40, async ({ bytes, pick, split }) => {
			const payload = bytes(pick([0, 1, 99, 32_767, 32_768, 32_769, 70_000]));
			const embed = async (png: Uint8Array[], chunks: Uint8Array[]) => {
				const writer = createPNGTextChunkWriter(readableFromChunks(png));
				const [output] = await Promise.all([
					readAllBytes(writer.readable),
					readableFromChunks(chunks).pipeTo(writer.writable),
				]);
				return output;
			};

			const png = await embed([MINIMAL_PNG], [payload]);
			await expect(
				embed(split(MINIMAL_PNG, 9), split(payload, 9_000)),
			).resolves.toEqual(png);
			for (const extract of [extractPNGTextChunk, streamPNGTextChunk]) {
				await expect(
					readAllBytes(extract(readableFromChunks(split(png, 5_000)))),
				).resolves.toEqual(payload);
			}
		}));

	it("ByteQueue behaves like one contiguous buffer", () =>
		forSeeds(200, ({ below, bytes }) => {
			const queue = createByteQueue();
			let model: number[] = [];
			for (let step = 0; step < 100; step++) {
				const length = below(model.length + 1);
				switch (below(6)) {
					case 0:
						expect(Array.from(queue.read(length))).toEqual(
							model.splice(0, length),
						);
						break;
					case 1: {
						const target = new Uint8Array(length);
						queue.readInto(target);
						expect(Array.from(target)).toEqual(model.splice(0, length));
						break;
					}
					case 2:
						queue.discard(length);
						model = model.slice(length);
						break;
					default: {
						const chunk = bytes(below(6));
						queue.append(chunk);
						model.push(...chunk);
					}
				}
				expect(queue.byteLength).toBe(model.length);
				expect(queue.indexOf(0)).toBe(model.indexOf(0));
			}
		}));
});

describe.each(["native", "fallback"])("base64 (%s)", (implementation) => {
	afterEach(() => vi.unstubAllGlobals());

	it("round-trips across chunk boundaries", async () => {
		const reference = (bytes: Uint8Array) =>
			btoa(String.fromCharCode(...bytes));
		if (implementation === "fallback") {
			class Uint8ArrayWithoutBase64 extends Uint8Array {}
			Object.assign(Uint8ArrayWithoutBase64, { fromBase64: undefined });
			Object.assign(Uint8ArrayWithoutBase64.prototype, { toBase64: undefined });
			vi.stubGlobal("Uint8Array", Uint8ArrayWithoutBase64);
		}

		await forSeeds(200, async ({ below, bytes, split }) => {
			const data = bytes(below(60));
			const input = split(data, 7).map((part) => new Uint8Array(part));
			const text = await readAllChunks(
				readableFromChunks(input).pipeThrough(new Base64EncodeStream()),
			);
			expect(text.join("")).toBe(reference(data));

			const wrapped = split(text.join(""), 5).join("\r\n");
			const decoded = await readAllBytes(
				readableFromChunks(split(wrapped, 6)).pipeThrough(
					new Base64DecodeStream(),
				),
			);
			expect(Array.from(decoded)).toEqual(Array.from(data));

			const urlText = (await readAllChunks(encodeBase64UrlStream(input))).join(
				"",
			);
			expect(urlText).toBe(
				reference(data)
					.replaceAll("+", "-")
					.replaceAll("/", "_")
					.replaceAll("=", ""),
			);
			const urlDecoded = await readAllBytes(
				decodeBase64UrlStream(readableFromChunks(split(urlText, 6))),
			);
			expect(Array.from(urlDecoded)).toEqual(Array.from(data));
		});
	});
});
