import { createByteQueue } from "../byte-queue";
import { crc32 } from "./crc32";

const PNG_SIGNATURE = Uint8Array.of(
	0x89,
	0x50,
	0x4e,
	0x47,
	0x0d,
	0x0a,
	0x1a,
	0x0a,
);

const LENGTH_SIZE = 4;
const CRC_SIZE = 4;
export const CHUNK_DATA_OFFSET = 8;

/** Not a chunk type: marks the signature that comes before the chunks. */
const SIGNATURE = 0;
export const IEND = 0x4945_4e44;
export const tEXt = 0x7445_5874;

export const viewOf = (bytes: Uint8Array): DataView =>
	new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** Allocates a chunk; the caller fills in the data before `sealChunk()`. */
export function allocateChunk(
	type: number,
	dataLength: number,
): Uint8Array<ArrayBuffer> {
	const chunk = new Uint8Array(CHUNK_DATA_OFFSET + dataLength + CRC_SIZE);
	const view = viewOf(chunk);
	view.setUint32(0, dataLength);
	view.setUint32(LENGTH_SIZE, type);
	return chunk;
}

export function sealChunk(chunk: Uint8Array): Uint8Array {
	const crcOffset = chunk.length - CRC_SIZE;
	viewOf(chunk).setUint32(
		crcOffset,
		crc32(chunk.subarray(LENGTH_SIZE, crcOffset)),
	);
	return chunk;
}

export const chunkData = (chunk: Uint8Array): Uint8Array =>
	chunk.subarray(CHUNK_DATA_OFFSET, chunk.length - CRC_SIZE);

function assertSignature(signature: Uint8Array): void {
	if (PNG_SIGNATURE.some((byte, index) => signature[index] !== byte)) {
		throw new Error("PNG signature is invalid");
	}
}

function assertChunkType(typeBytes: Uint8Array): void {
	if (typeBytes.some((byte) => !/[A-Za-z]/.test(String.fromCharCode(byte)))) {
		throw new Error("PNG chunk type must be 4 ASCII letters");
	}
}

/**
 * Yields the signature and every chunk, including its length, type and CRC. IEND
 * is held back until the end of the source is confirmed.
 *
 * Chunks for which `wants` is false are only validated, without buffering them.
 */
export async function* readChunks(
	reader: ReadableStreamDefaultReader<Uint8Array>,
	wants: (type: number) => boolean = () => true,
): AsyncGenerator<{ type: number; chunk: Uint8Array }, void, void> {
	const queue = createByteQueue();
	const fill = async (length: number, part: string): Promise<void> => {
		while (queue.byteLength < length) {
			const { done, value } = await reader.read();
			if (done) throw new Error(`PNG ${part} is truncated`);
			queue.append(value);
		}
	};

	await fill(PNG_SIGNATURE.length, "signature");
	const signature = queue.read(PNG_SIGNATURE.length).slice();
	assertSignature(signature);
	yield { type: SIGNATURE, chunk: signature };

	while (true) {
		if (queue.byteLength === 0) {
			const { done, value } = await reader.read();
			if (done) throw new Error("PNG is missing IEND");
			queue.append(value);
			continue;
		}

		await fill(CHUNK_DATA_OFFSET, "chunk header");
		const header = queue.read(CHUNK_DATA_OFFSET);
		assertChunkType(header.subarray(LENGTH_SIZE));
		const dataLength = viewOf(header).getUint32(0);
		const type = viewOf(header).getUint32(LENGTH_SIZE);
		let crc = crc32(header.subarray(LENGTH_SIZE));
		let chunk: Uint8Array | undefined;

		if (type === IEND || wants(type)) {
			await fill(dataLength + CRC_SIZE, "chunk data");
			chunk = new Uint8Array(CHUNK_DATA_OFFSET + dataLength + CRC_SIZE);
			chunk.set(header);
			queue.readInto(chunk.subarray(CHUNK_DATA_OFFSET));
			crc = crc32(chunkData(chunk), crc);
		} else {
			for (let remaining = dataLength; remaining > 0; ) {
				await fill(1, "chunk data");
				const bytes = queue.read(Math.min(remaining, queue.byteLength));
				crc = crc32(bytes, crc);
				remaining -= bytes.length;
			}
			await fill(CRC_SIZE, "chunk data");
		}

		const expected = viewOf(
			chunk?.subarray(-CRC_SIZE) ?? queue.read(CRC_SIZE),
		).getUint32(0);
		if (crc !== expected) throw new Error("PNG chunk CRC mismatch");

		if (type === IEND) {
			if (dataLength !== 0) throw new Error("PNG IEND chunk must be empty");
			while (queue.byteLength === 0) {
				const { done, value } = await reader.read();
				if (done) {
					if (chunk) yield { type, chunk };
					return;
				}
				queue.append(value);
			}
			throw new Error("PNG has trailing bytes after IEND");
		}
		if (chunk) yield { type, chunk };
	}
}
