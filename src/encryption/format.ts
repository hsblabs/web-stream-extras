/** The stream starts with `salt (16) | record size (uint32 BE) | version (1)`. */
export const HEADER_SIZE = 21;
export const SALT_LENGTH = 16;
export const TAG_LENGTH = 16;
export const DELIMITER_LENGTH = 1;

const VERSION_OFFSET = SALT_LENGTH + 4;
const MAX_UINT32 = 0xffff_ffff;

export const LEGACY_VERSION = 0;
export const CURRENT_VERSION = 1;
export type HeaderVersion = typeof LEGACY_VERSION | typeof CURRENT_VERSION;

export const INTERMEDIATE_DELIMITER = 1;
export const FINAL_DELIMITER = 2;

export interface Header {
	salt: Uint8Array<ArrayBuffer>;
	recordSize: number;
	version: HeaderVersion;
}

function assertHasPayload(recordSize: number, label: string): void {
	if (recordSize <= TAG_LENGTH + DELIMITER_LENGTH) {
		throw new Error(`${label} is too small`);
	}
}

export function assertRecordSize(recordSize: number, label: string): void {
	if (!Number.isInteger(recordSize)) {
		throw new Error(`${label} must be an integer`);
	}
	if (recordSize > MAX_UINT32) {
		throw new Error(`${label} must fit in 4 bytes`);
	}
	assertHasPayload(recordSize, label);
}

export function createHeader(
	salt: Uint8Array,
	recordSize: number,
): Uint8Array<ArrayBuffer> {
	const header = new Uint8Array(HEADER_SIZE);
	header.set(salt);
	const view = new DataView(header.buffer);
	view.setUint32(SALT_LENGTH, recordSize);
	view.setUint8(VERSION_OFFSET, CURRENT_VERSION);
	return header;
}

export function readHeader(header: Uint8Array<ArrayBuffer>): Header {
	const view = new DataView(header.buffer, header.byteOffset);
	const version = view.getUint8(VERSION_OFFSET);
	if (version !== LEGACY_VERSION && version !== CURRENT_VERSION) {
		throw new Error("Unsupported header version");
	}

	const recordSize = view.getUint32(SALT_LENGTH);
	assertHasPayload(recordSize, "Record size in header");
	return { salt: header.subarray(0, SALT_LENGTH), recordSize, version };
}

export function removePadding(record: Uint8Array, isLast: boolean): Uint8Array {
	let end = record.length - 1;
	while (end >= 0 && record[end] === 0) end--;

	if (end < 0) throw new Error("No delimiter found in record");
	if (isLast && record[end] !== FINAL_DELIMITER) {
		throw new Error("Delimiter of final record is not 2");
	}
	if (!isLast && record[end] !== INTERMEDIATE_DELIMITER) {
		throw new Error("Delimiter of intermediate record is not 1");
	}

	const payload = record.subarray(0, end);
	// Do not keep a mostly padded record alive for a small payload.
	return end * 2 >= record.length ? payload : payload.slice();
}
