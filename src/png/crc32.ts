const SLICES = 8;
let tables: Uint32Array | undefined;

/** `tables[slice * 256 + byte]` advances `byte` over `slice` more zero bytes. */
function createTables(): Uint32Array {
	const result = new Uint32Array(SLICES * 256);
	for (let byte = 0; byte < 256; byte++) {
		let value = byte;
		for (let bit = 0; bit < 8; bit++) {
			value = (value >>> 1) ^ (value & 1 ? 0xedb8_8320 : 0);
		}
		result[byte] = value;
	}
	for (let index = 256; index < result.length; index++) {
		const previous = result[index - 256] as number;
		result[index] = (previous >>> 8) ^ (result[previous & 0xff] as number);
	}
	return result;
}

/** Returns the CRC-32 of `bytes` appended to data whose CRC-32 is `crc`. */
export function crc32(bytes: Uint8Array, crc = 0): number {
	tables ??= createTables();
	const t = tables as Uint32Array & number[];
	const b = bytes as Uint8Array & number[];
	const blocksEnd = b.length - (b.length % SLICES);
	let value = ~crc;
	let i = 0;

	for (; i < blocksEnd; i += SLICES) {
		value ^= b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24);
		value =
			t[1792 + (value & 0xff)] ^
			t[1536 + ((value >>> 8) & 0xff)] ^
			t[1280 + ((value >>> 16) & 0xff)] ^
			t[1024 + (value >>> 24)] ^
			t[768 + b[i + 4]] ^
			t[512 + b[i + 5]] ^
			t[256 + b[i + 6]] ^
			t[b[i + 7]];
	}
	for (; i < b.length; i++) {
		value = t[(value ^ b[i]) & 0xff] ^ (value >>> 8);
	}

	return ~value >>> 0;
}
