import {
	decodeCOBSInto,
	encodeCOBSInto,
	maxEncodedCOBSLength,
	measureDecodedCOBS,
} from "../cobs/frame";
import { growBuffer, stringToBinary } from "../shared/binary";
import {
	allocateChunk,
	CHUNK_DATA_OFFSET,
	chunkData,
	sealChunk,
	tEXt,
	viewOf,
} from "./chunks";
import { crc32 } from "./crc32";

/**
 * A payload is stored in tEXt chunks as `KEYWORD NUL COBS(segment)`:
 *
 *   data segment:     `MAGIC | version | 0 | index (uint32) | data`
 *   manifest segment: `MAGIC | version | 1 | data segments (uint32) | CRC-32`
 */
const KEYWORD = "hsblabs-web-stream-extras-bin\0";
const MAGIC = 0x4853_4250; // "HSBP"
const VERSION = 2;
const KIND_DATA = 0;
const KIND_MANIFEST = 1;
const DATA_HEADER_LENGTH = 10;
const MANIFEST_LENGTH = 14;
const MAX_SEGMENT_LENGTH = DATA_HEADER_LENGTH + 32 * 1024;

export const isPayloadChunk = (type: number, chunk: Uint8Array): boolean => {
	if (type !== tEXt || chunkData(chunk).length < KEYWORD.length) {
		return false;
	}
	for (let i = 0; i < KEYWORD.length; i++) {
		if (chunk[CHUNK_DATA_OFFSET + i] !== KEYWORD.charCodeAt(i)) return false;
	}
	return true;
};

/** Regroups payload bytes into chunks that hold a full segment each. */
export class PayloadWriter {
	#segment = new Uint8Array(MANIFEST_LENGTH);
	#segmentLength = DATA_HEADER_LENGTH;
	#encoded = new Uint8Array(0);
	#crc = 0;
	#segmentCount = 0;

	push(bytes: Uint8Array, emit: (chunk: Uint8Array) => void): void {
		this.#crc = crc32(bytes, this.#crc);
		for (let start = 0; start < bytes.length; ) {
			if (this.#segmentLength === MAX_SEGMENT_LENGTH) {
				emit(this.#takeSegment());
			}
			const part = bytes.subarray(
				start,
				start + MAX_SEGMENT_LENGTH - this.#segmentLength,
			);
			const length = this.#segmentLength + part.length;
			this.#segment = growBuffer(
				this.#segment,
				this.#segmentLength,
				length,
				MAX_SEGMENT_LENGTH,
			);
			this.#segment.set(part, this.#segmentLength);
			this.#segmentLength = length;
			start += part.length;
		}
	}

	end(emit: (chunk: Uint8Array) => void): void {
		if (this.#segmentLength > DATA_HEADER_LENGTH) emit(this.#takeSegment());
		viewOf(this.#segment).setUint32(DATA_HEADER_LENGTH, this.#crc);
		emit(this.#createChunk(KIND_MANIFEST, MANIFEST_LENGTH));
	}

	#takeSegment(): Uint8Array {
		const chunk = this.#createChunk(KIND_DATA, this.#segmentLength);
		this.#segmentLength = DATA_HEADER_LENGTH;
		this.#segmentCount++;
		return chunk;
	}

	#createChunk(kind: number, segmentLength: number): Uint8Array {
		const view = viewOf(this.#segment);
		view.setUint32(0, MAGIC);
		view.setUint8(4, VERSION);
		view.setUint8(5, kind);
		view.setUint32(6, this.#segmentCount);

		const maxEncodedLength = maxEncodedCOBSLength(segmentLength);
		if (maxEncodedLength > this.#encoded.length) {
			this.#encoded = new Uint8Array(maxEncodedLength);
		}
		const encodedLength = encodeCOBSInto(
			this.#segment.subarray(0, segmentLength),
			this.#encoded,
		);
		const chunk = allocateChunk(tEXt, KEYWORD.length + encodedLength);
		chunk.set(stringToBinary(KEYWORD), CHUNK_DATA_OFFSET);
		chunk.set(
			this.#encoded.subarray(0, encodedLength),
			CHUNK_DATA_OFFSET + KEYWORD.length,
		);
		return sealChunk(chunk);
	}
}

/** Validates payload chunks and returns the data they carry. */
export class PayloadReader {
	#buffer = new Uint8Array(0);
	#crc = 0;
	#segmentCount = 0;
	#manifest: { segmentCount: number; crc: number } | undefined;

	/** Returns nothing for the manifest. */
	read(chunk: Uint8Array): Uint8Array | undefined {
		const encoded = chunkData(chunk).subarray(KEYWORD.length);
		const segmentLength = measureDecodedCOBS(encoded);
		if (segmentLength < DATA_HEADER_LENGTH) {
			throw new Error("PNG payload segment header is truncated");
		}
		if (segmentLength > this.#buffer.length) {
			this.#buffer = new Uint8Array(segmentLength);
		}
		const segment = this.#buffer.subarray(0, segmentLength);
		decodeCOBSInto(encoded, segment);

		const view = viewOf(segment);
		if (view.getUint32(0) !== MAGIC) {
			throw new Error("PNG payload segment magic is invalid");
		}
		if (view.getUint8(4) !== VERSION) {
			throw new Error("PNG payload segment version is invalid");
		}
		const kind = view.getUint8(5);
		const count = view.getUint32(6);

		if (kind === KIND_MANIFEST) {
			if (segment.length !== MANIFEST_LENGTH) {
				throw new Error("PNG payload manifest header is invalid");
			}
			if (this.#manifest) {
				throw new Error("PNG payload manifest is duplicated");
			}
			this.#manifest = {
				segmentCount: count,
				crc: view.getUint32(DATA_HEADER_LENGTH),
			};
			return undefined;
		}
		if (kind !== KIND_DATA) {
			throw new Error("PNG payload segment kind is invalid");
		}
		if (this.#manifest) {
			throw new Error("PNG payload data appears after manifest");
		}
		if (count !== this.#segmentCount) {
			throw new Error("PNG payload segment index is invalid");
		}

		const data = segment.slice(DATA_HEADER_LENGTH);
		this.#crc = crc32(data, this.#crc);
		this.#segmentCount++;
		return data;
	}

	assertComplete(): void {
		if (!this.#manifest) {
			throw new Error("PNG does not contain an embedded payload");
		}
		if (this.#segmentCount !== this.#manifest.segmentCount) {
			throw new Error("PNG payload segment count is incomplete");
		}
		if (this.#crc !== this.#manifest.crc) {
			throw new Error("PNG payload CRC mismatch");
		}
	}
}
