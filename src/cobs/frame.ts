const DELIMITER = 0x00;
const FULL_BLOCK_CODE = 0xff;
const FULL_BLOCK_DATA_LENGTH = FULL_BLOCK_CODE - 1;

/** Encodes `frame` into `target` and returns the encoded length. */
export function encodeCOBSInto(frame: Uint8Array, target: Uint8Array): number {
	let codeIndex = 0;
	let end = 1;

	for (let i = 0; i < frame.length; i++) {
		const value = frame[i] as number;
		if (value !== DELIMITER) {
			target[end++] = value;
			if (end - codeIndex !== FULL_BLOCK_CODE) continue;
		}
		target[codeIndex] = end - codeIndex;
		codeIndex = end++;
	}

	target[codeIndex] = end - codeIndex;
	return end;
}

export function maxEncodedCOBSLength(frameLength: number): number {
	return frameLength + 1 + Math.floor(frameLength / FULL_BLOCK_DATA_LENGTH);
}

/** Validates the block structure and returns the decoded length. */
export function measureDecodedCOBS(encoded: Uint8Array): number {
	if (encoded.length === 0) {
		throw new Error("Invalid COBS frame: empty encoded payload.");
	}

	let length = -1;
	let index = 0;
	let code = 0;
	while (index < encoded.length) {
		// The previous block ended with an implicit zero, unless it was full.
		if (code !== FULL_BLOCK_CODE) length++;
		code = encoded[index] as number;
		if (code === DELIMITER) {
			throw new Error("Invalid COBS frame: code byte must not be 0x00.");
		}
		length += code - 1;
		index += code;
	}
	if (index > encoded.length) {
		throw new Error("Invalid COBS frame: truncated block.");
	}
	return length;
}

/** Decodes a frame that `measureDecodedCOBS()` accepted. */
export function decodeCOBSInto(encoded: Uint8Array, target: Uint8Array): void {
	// Decoding only replaces code bytes by zeros and drops those of full blocks,
	// so everything between two full blocks moves as one run.
	let runStart = 1;
	let runTarget = 0;
	let index = 0;
	while (index < encoded.length) {
		const code = encoded[index] as number;
		index += code;
		if (code === FULL_BLOCK_CODE || index >= encoded.length) {
			target.set(encoded.subarray(runStart, index), runTarget);
			runTarget += index - runStart;
			runStart = index + 1;
		}
	}

	index = 0;
	let position = 0;
	while (index < encoded.length) {
		const code = encoded[index] as number;
		index += code;
		position += code - 1;
		if (code !== FULL_BLOCK_CODE && index < encoded.length) {
			target[position++] = DELIMITER;
		}
	}
}
