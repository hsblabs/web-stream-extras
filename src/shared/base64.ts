export type Base64Alphabet = "base64" | "base64url";

const FALLBACK_BLOCK_LENGTH = 0x6000;

export function encodeBase64(
	bytes: Uint8Array,
	alphabet: Base64Alphabet,
	omitPadding: boolean,
): string {
	if (typeof bytes.toBase64 === "function") {
		return bytes.toBase64({ alphabet, omitPadding });
	}

	let text = "";
	for (let start = 0; start < bytes.length; start += FALLBACK_BLOCK_LENGTH) {
		text += btoa(
			String.fromCharCode(
				...bytes.subarray(start, start + FALLBACK_BLOCK_LENGTH),
			),
		);
	}
	if (alphabet === "base64url") {
		text = text.replaceAll("+", "-").replaceAll("/", "_");
	}
	return omitPadding ? text.replace(/=+$/, "") : text;
}

export function decodeBase64(
	text: string,
	alphabet: Base64Alphabet,
): Uint8Array {
	if (typeof Uint8Array.fromBase64 === "function") {
		return Uint8Array.fromBase64(text, { alphabet });
	}

	const binary = atob(
		alphabet === "base64url"
			? text.replaceAll("-", "+").replaceAll("_", "/")
			: text,
	);
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) {
		bytes[i] = binary.charCodeAt(i);
	}
	return bytes;
}
