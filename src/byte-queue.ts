export interface ByteQueue {
	readonly byteLength: number;
	append(chunk: Uint8Array): void;
	discard(length: number): void;
	indexOf(value: number): number;
	read(length: number): Uint8Array;
	readInto(target: Uint8Array): void;
}

const MIN_COMPACTED_CHUNKS = 32;

export function createByteQueue(): ByteQueue {
	let chunks: Uint8Array[] = [];
	let head = 0;
	let headOffset = 0;
	let byteLength = 0;

	const assertAvailable = (length: number): void => {
		if (!Number.isInteger(length) || length < 0) {
			throw new RangeError(`Length must be a non-negative integer: ${length}`);
		}
		if (length > byteLength) {
			throw new RangeError(
				`Length exceeds buffered data: ${length} > ${byteLength}`,
			);
		}
	};

	/** Removes `length` bytes, copying them when there is a target. */
	const consume = (length: number, target?: Uint8Array): void => {
		let offset = 0;
		while (offset < length) {
			const chunk = chunks[head] as Uint8Array;
			const end = Math.min(headOffset + length - offset, chunk.byteLength);
			target?.set(
				headOffset === 0 && end === chunk.byteLength
					? chunk
					: chunk.subarray(headOffset, end),
				offset,
			);
			offset += end - headOffset;
			headOffset = end;
			if (end === chunk.byteLength) {
				head++;
				headOffset = 0;
			}
		}
		byteLength -= length;

		if (byteLength === 0) {
			chunks = [];
			head = 0;
		} else if (head >= MIN_COMPACTED_CHUNKS && head * 2 >= chunks.length) {
			chunks = chunks.slice(head);
			head = 0;
		}
	};

	return {
		get byteLength() {
			return byteLength;
		},
		append(chunk) {
			if (chunk.byteLength === 0) return;
			chunks.push(chunk);
			byteLength += chunk.byteLength;
		},
		discard(length) {
			assertAvailable(length);
			consume(length);
		},
		indexOf(value) {
			let position = -headOffset;
			for (let index = head; index < chunks.length; index++) {
				const chunk = chunks[index] as Uint8Array;
				const found = chunk.indexOf(value, index === head ? headOffset : 0);
				if (found !== -1) return position + found;
				position += chunk.byteLength;
			}
			return -1;
		},
		read(length) {
			assertAvailable(length);
			if (length === 0) return new Uint8Array(0);

			const chunk = chunks[head] as Uint8Array;
			const end = headOffset + length;
			if (end <= chunk.byteLength) {
				const view =
					length === chunk.byteLength ? chunk : chunk.subarray(headOffset, end);
				consume(length);
				return view;
			}

			const bytes = new Uint8Array(length);
			consume(length, bytes);
			return bytes;
		},
		readInto(target) {
			assertAvailable(target.byteLength);
			consume(target.byteLength, target);
		},
	};
}
