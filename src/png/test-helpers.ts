/** An independent, whole-buffer implementation of the format to test against. */
import { decodeCOBSFrame, encodeCOBSFrame } from "../cobs";

export const PNG_SIGNATURE = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10);
export const PNG_INTERNAL_TEXT_CHUNK_KEYWORD = "hsblabs-web-stream-extras-bin";
export const PNG_PAYLOAD_MAGIC = new TextEncoder().encode("HSBP");
export const PNG_PAYLOAD_VERSION = 2;
export const PNG_PAYLOAD_SEGMENT_DATA_MAX_LENGTH = 32 * 1024;

export interface PNGChunk {
	crc: number;
	data: Uint8Array;
	raw: Uint8Array;
	type: string;
}

const keywordPrefix = `${PNG_INTERNAL_TEXT_CHUNK_KEYWORD}\0`;

const uint32 = (value: number): number[] => [
	value >>> 24,
	(value >>> 16) & 0xff,
	(value >>> 8) & 0xff,
	value & 0xff,
];

const readUint32 = (bytes: Uint8Array, offset: number): number =>
	new DataView(bytes.buffer, bytes.byteOffset).getUint32(offset);

const latin1 = (bytes: Uint8Array): string =>
	Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");

const join = (...parts: ArrayLike<number>[]): Uint8Array => {
	const bytes = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.length;
	}
	return bytes;
};

export function crc32(bytes: Uint8Array): number {
	let crc = 0xffff_ffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit++) {
			crc = crc & 1 ? (crc >>> 1) ^ 0xedb8_8320 : crc >>> 1;
		}
	}
	return ~crc >>> 0;
}

export function createChunk(type: string, data: Uint8Array): Uint8Array {
	const body = join(new TextEncoder().encode(type), data);
	return join(uint32(data.length), body, uint32(crc32(body)));
}

export const createTextChunk = (
	text: Uint8Array,
	keyword = PNG_INTERNAL_TEXT_CHUNK_KEYWORD,
): Uint8Array =>
	createChunk("tEXt", join(new TextEncoder().encode(`${keyword}\0`), text));

const createSegment = (
	kind: number,
	count: number,
	data: ArrayLike<number>,
): Uint8Array =>
	encodeCOBSFrame(
		join(PNG_PAYLOAD_MAGIC, [PNG_PAYLOAD_VERSION, kind], uint32(count), data),
	);

export const createPayloadDataSegment = (input: {
	segmentData: Uint8Array;
	segmentIndex: number;
}): Uint8Array => createSegment(0, input.segmentIndex, input.segmentData);

export const createPayloadManifestSegment = (input: {
	payloadCrc32: number;
	segmentCount: number;
}): Uint8Array =>
	createSegment(1, input.segmentCount, uint32(input.payloadCrc32));

export function parsePayloadSegment(encoded: Uint8Array) {
	const raw = decodeCOBSFrame(encoded);
	const common = { magic: raw.slice(0, 4), raw, version: raw[4] };

	return raw[5] === 1
		? {
				...common,
				kind: "manifest" as const,
				payloadCrc32: readUint32(raw, 10),
				segmentCount: readUint32(raw, 6),
			}
		: {
				...common,
				kind: "data" as const,
				segmentData: raw.slice(10),
				segmentIndex: readUint32(raw, 6),
			};
}

export function parsePNGBytes(png: Uint8Array): PNGChunk[] {
	const chunks: PNGChunk[] = [];
	for (let offset = PNG_SIGNATURE.length; offset < png.length; ) {
		const dataEnd = offset + 8 + readUint32(png, offset);
		const raw = png.slice(offset, dataEnd + 4);
		const crc = readUint32(png, dataEnd);
		if (crc !== crc32(raw.subarray(4, -4))) throw new Error("CRC mismatch");
		chunks.push({
			crc,
			data: raw.slice(8, -4),
			raw,
			type: latin1(raw.subarray(4, 8)),
		});
		offset = dataEnd + 4;
	}
	return chunks;
}

export const isInternalTextChunk = ({ data, type }: PNGChunk): boolean =>
	type === "tEXt" &&
	latin1(data.subarray(0, keywordPrefix.length)) === keywordPrefix;

export const getInternalTextChunkPayload = ({ data }: PNGChunk): Uint8Array =>
	data.subarray(keywordPrefix.length);
