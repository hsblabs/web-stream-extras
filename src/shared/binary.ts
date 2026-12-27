const MAX_RANDOM_BYTES_PER_CALL = 65_536;

export function stringToBinary(value: string): Uint8Array {
	return new TextEncoder().encode(value);
}

export function binaryToString(value: AllowSharedBufferSource): string {
	return new TextDecoder().decode(value);
}

export function randomBytes(size: number): Uint8Array {
	const bytes = new Uint8Array(size);
	for (let offset = 0; offset < size; offset += MAX_RANDOM_BYTES_PER_CALL) {
		crypto.getRandomValues(
			bytes.subarray(offset, offset + MAX_RANDOM_BYTES_PER_CALL),
		);
	}
	return bytes;
}

export function concatBytes(chunks: readonly Uint8Array[]): Uint8Array {
	let length = 0;
	for (const chunk of chunks) length += chunk.byteLength;

	const bytes = new Uint8Array(length);
	let offset = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return bytes;
}

/**
 * Returns a buffer of at least `length` and at most `maxLength` bytes that starts
 * with the first `usedLength` bytes of `buffer`.
 */
export function growBuffer(
	buffer: Uint8Array<ArrayBuffer>,
	usedLength: number,
	length: number,
	maxLength: number,
): Uint8Array<ArrayBuffer> {
	if (length <= buffer.length) return buffer;
	const grown = new Uint8Array(
		Math.min(Math.max(length, usedLength * 4), maxLength),
	);
	grown.set(buffer.subarray(0, usedLength));
	return grown;
}
