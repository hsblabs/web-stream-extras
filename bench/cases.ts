import type * as Library from "../src/index.ts";

export type Api = typeof Library;

export interface BenchCase {
	setup(api: Api): Promise<() => Promise<unknown>> | (() => Promise<unknown>);
	/** Logical input size, used to report throughput. */
	bytes?: number;
}

const KIB = 1024;
const MIB = 1024 * KIB;

function noise(length: number, seed = 1): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(length);
	let state = seed;
	for (let i = 0; i < length; i++) {
		state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
		bytes[i] = state >>> 24;
	}
	return bytes;
}

function source<T extends Uint8Array | string>(
	data: T,
	chunkSize: number,
): ReadableStream<T> {
	let offset = 0;
	return new ReadableStream<T>(
		{
			pull(controller) {
				if (offset >= data.length) return controller.close();
				const end = Math.min(offset + chunkSize, data.length);
				controller.enqueue(
					(typeof data === "string"
						? data.slice(offset, end)
						: data.subarray(offset, end)) as T,
				);
				offset = end;
			},
		},
		{ highWaterMark: 0 },
	);
}

async function drain(stream: ReadableStream<unknown>): Promise<number> {
	const reader = stream.getReader();
	let count = 0;
	while (!(await reader.read()).done) count++;
	return count;
}

async function collect(
	stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array<ArrayBuffer>> {
	const chunks: Uint8Array<ArrayBuffer>[] = [];
	const reader = stream.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) return new Uint8Array(await new Blob(chunks).arrayBuffer());
		chunks.push(value as Uint8Array<ArrayBuffer>);
	}
}

const encoder = new TextEncoder();
const line = `${"abcdefgh ".repeat(9)}end`;
const text = `${line}\n`.repeat(Math.ceil((2 * MIB) / (line.length + 1)));
const textBytes = encoder.encode(text);
const events = Array.from({ length: 20_000 }, (_, id) => ({
	id,
	type: "created",
	tags: ["a", "b"],
}));
const jsonl = encoder.encode(
	events.map((event) => `${JSON.stringify(event)}\n`).join(""),
);
const words = Array.from({ length: 50_000 }, (_, i) => `word-${i} `);
const binary = noise(4 * MIB);
const smallFrames = Array.from({ length: 20_000 }, (_, i) => noise(64, i + 1));
const encKey = noise(32, 7);
const salt = noise(16, 8);

function* iterate<T>(items: T[]): Generator<T> {
	yield* items;
}

function chunk(ty: string, data: Uint8Array, api: Api): Uint8Array {
	void api;
	const body = new Uint8Array(4 + data.length);
	body.set(encoder.encode(ty));
	body.set(data, 4);
	let crc = -1;
	for (const byte of body) {
		crc ^= byte;
		for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
	}
	const out = new Uint8Array(12 + data.length);
	const view = new DataView(out.buffer);
	view.setUint32(0, data.length);
	out.set(body, 4);
	view.setUint32(8 + data.length, ~crc >>> 0);
	return out;
}

async function createPNG(api: Api): Promise<Uint8Array> {
	const parts = [
		Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
		chunk("IHDR", new Uint8Array(13), api),
		...Array.from({ length: 16 }, (_, i) =>
			chunk("IDAT", noise(64 * KIB, i + 1), api),
		),
		chunk("IEND", new Uint8Array(0), api),
	] as Uint8Array<ArrayBuffer>[];
	return new Uint8Array(await new Blob(parts).arrayBuffer());
}

async function embed(api: Api, png: Uint8Array, payload: Uint8Array) {
	const writer = api.createPNGTextChunkWriter(source(png, 64 * KIB));
	const [output] = await Promise.all([
		collect(writer.readable),
		source(payload, 64 * KIB).pipeTo(writer.writable),
	]);
	return output;
}

const encrypt =
	(recordSize: number, chunkSize: number, maxInFlightRecords = 1, size = 4) =>
	(api: Api) => {
		const input = noise(size * MIB);
		return () =>
			drain(
				api.encryptStream(encKey, source(input, chunkSize), {
					recordSize,
					salt,
					maxInFlightRecords,
				}),
			);
	};

const decrypt =
	(recordSize: number, chunkSize: number, maxInFlightRecords = 1, size = 4) =>
	async (api: Api) => {
		const input = await collect(
			api.encryptStream(encKey, source(noise(size * MIB), 64 * KIB), {
				recordSize,
				salt,
			}),
		);
		return () =>
			drain(
				api.decryptStream(encKey, source(input, chunkSize), {
					maxInFlightRecords,
				}),
			);
	};

export const cases: Record<string, BenchCase> = {
	"root/readAllBytes 20k chunks": {
		setup: (api) => () =>
			api.readAllBytes(source(binary.subarray(0, 20_000), 1)),
	},
	"root/readableFromChunks 20k": {
		setup: (api) => () => drain(api.readableFromChunks(words.slice(0, 20_000))),
	},
	"root/byteQueue fragmented": {
		bytes: MIB,
		setup: (api) => async () => {
			const queue = api.createByteQueue();
			for (let i = 0; i < 16_384; i++) {
				queue.append(binary.subarray(i * 64, i * 64 + 64));
				if (queue.byteLength >= 1000) queue.read(1000);
			}
		},
	},
	"text/split lines 64KiB chunks": {
		bytes: textBytes.length,
		setup: (api) => () =>
			drain(api.splitLinesStream(source(textBytes, 64 * KIB))),
	},
	"text/split lines (class)": {
		bytes: textBytes.length,
		setup: (api) => () =>
			drain(source(textBytes, 64 * KIB).pipeThrough(new api.LineSplitStream())),
	},
	"text/split one 128KiB line in 16B chunks": {
		bytes: 128 * KIB,
		setup: (api) => () =>
			drain(api.splitLinesStream(source("x".repeat(128 * KIB), 16))),
	},
	"text/decode 1KiB chunks": {
		bytes: textBytes.length,
		setup: (api) => () => drain(api.decodeTextStream(source(textBytes, KIB))),
	},
	"text/encode iterable 50k": {
		setup: (api) => () => drain(api.encodeTextStream(iterate(words))),
	},
	"text/join array 50k": {
		setup: (api) => () => drain(api.joinLinesStream(words)),
	},
	"jsonl/parse 64KiB chunks": {
		bytes: jsonl.length,
		setup: (api) => () => drain(api.parseJSONLStream(source(jsonl, 64 * KIB))),
	},
	"jsonl/encode array 20k": {
		bytes: jsonl.length,
		setup: (api) => () => drain(api.encodeJSONLStream(events)),
	},
	"base64/encode 64KiB chunks": {
		bytes: binary.length,
		setup: (api) => () =>
			drain(api.encodeBase64Stream(source(binary, 64 * KIB))),
	},
	"base64/decode 64KiB chunks": {
		bytes: MIB,
		setup: (api) => {
			const input = Buffer.from(binary.subarray(0, MIB)).toString("base64");
			return () => drain(api.decodeBase64Stream(source(input, 64 * KIB)));
		},
	},
	"cobs/encodeFrame 64KiB": {
		bytes: 64 * KIB,
		setup: (api) => async () =>
			api.encodeCOBSFrame(binary.subarray(0, 64 * KIB)),
	},
	"cobs/decodeFrame 64KiB": {
		bytes: 64 * KIB,
		setup: (api) => {
			const input = api.encodeCOBSFrame(binary.subarray(0, 64 * KIB));
			return async () => api.decodeCOBSFrame(input);
		},
	},
	"cobs/stream decode 64B frames": {
		bytes: 20_000 * 64,
		setup: async (api) => {
			const input = await collect(
				api
					.readableFromChunks(smallFrames)
					.pipeThrough(api.createCOBSEncoderStream()),
			);
			return () => drain(api.readCOBS(source(input, 16 * KIB)));
		},
	},
	"cobs/stream decode 32KiB frame in 16B chunks": {
		bytes: 32 * KIB,
		setup: (api) => {
			const frame = api.encodeCOBSFrame(binary.subarray(0, 32 * KIB));
			const input = new Uint8Array(frame.length + 1);
			input.set(frame);
			return () => drain(api.readCOBS(source(input, 16)));
		},
	},
	"png/write 1MiB payload": {
		bytes: 2 * MIB,
		setup: async (api) => {
			const png = await createPNG(api);
			const payload = binary.subarray(0, MIB);
			return async () => {
				const writer = api.createPNGTextChunkWriter(source(png, 64 * KIB));
				await Promise.all([
					drain(writer.readable),
					source(payload, 64 * KIB).pipeTo(writer.writable),
				]);
			};
		},
	},
	"png/extract 1MiB payload": {
		bytes: 2 * MIB,
		setup: async (api) => {
			const png = await embed(
				api,
				await createPNG(api),
				binary.subarray(0, MIB),
			);
			return () => drain(api.extractPNGTextChunk(source(png, 64 * KIB)));
		},
	},
	"png/stream 1MiB payload": {
		bytes: 2 * MIB,
		setup: async (api) => {
			const png = await embed(
				api,
				await createPNG(api),
				binary.subarray(0, MIB),
			);
			return () => drain(api.streamPNGTextChunk(source(png, 64 * KIB)));
		},
	},
	"encryption/encrypt 64KiB records": {
		bytes: 4 * MIB,
		setup: encrypt(64 * KIB, 64 * KIB),
	},
	"encryption/decrypt 64KiB records": {
		bytes: 4 * MIB,
		setup: decrypt(64 * KIB, 64 * KIB),
	},
	"encryption/encrypt 4MiB records": {
		bytes: 16 * MIB,
		setup: encrypt(4 * MIB, 64 * KIB, 1, 16),
	},
	"encryption/decrypt 4MiB records": {
		bytes: 16 * MIB,
		setup: decrypt(4 * MIB, 64 * KIB, 1, 16),
	},
	"encryption/encrypt 64KiB records x4": {
		bytes: 4 * MIB,
		setup: encrypt(64 * KIB, 64 * KIB, 4),
	},
	"encryption/encrypt 64KiB record in 16B chunks": {
		bytes: 64 * KIB,
		setup: encrypt(64 * KIB, 16, 1, 1 / 16),
	},
	"encryption/round-trip 128B message": {
		bytes: 128,
		setup: (api) => () =>
			drain(
				api.decryptStream(
					encKey,
					api.encryptStream(encKey, source(binary.subarray(0, 128), 128), {
						salt,
					}),
				),
			),
	},
};
