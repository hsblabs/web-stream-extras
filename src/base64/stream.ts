import { decodeBase64, encodeBase64 } from "../shared/base64";
import { type Codec, readThrough, type StreamSource } from "../shared/codec";

export type Base64Variant = "base64" | "base64url";
export type Base64InputChunk = string | Uint8Array;

export interface Base64EncodeStreamOptions {
	variant?: Base64Variant;
	padding?: boolean;
}

export interface Base64DecodeStreamOptions {
	variant?: Base64Variant;
}

function createBase64EncodeCodec({
	variant = "base64",
	padding = variant === "base64",
}: Base64EncodeStreamOptions = {}): Codec<Uint8Array, string> {
	const group = new Uint8Array(3);
	let grouped = 0;

	return {
		transform(chunk, output) {
			let text = "";
			let start = 0;
			if (grouped > 0) {
				start = Math.min(3 - grouped, chunk.length);
				group.set(chunk.subarray(0, start), grouped);
				grouped += start;
				if (grouped < 3) return;
				text = encodeBase64(group, variant, !padding);
			}

			grouped = (chunk.length - start) % 3;
			const end = chunk.length - grouped;
			group.set(chunk.subarray(end));
			if (end > start) {
				text += encodeBase64(chunk.subarray(start, end), variant, !padding);
			}
			if (text !== "") output.enqueue(text);
		},
		flush(output) {
			if (grouped === 0) return;
			output.enqueue(
				encodeBase64(group.subarray(0, grouped), variant, !padding),
			);
		},
	};
}

function assertBase64Chars(text: string, variant: Base64Variant): void {
	const invalid = variant === "base64" ? /[^A-Za-z0-9+/=]/ : /[^A-Za-z0-9_\-=]/;
	if (invalid.test(text)) {
		throw new SyntaxError("Base64 input contains invalid characters");
	}
}

function assertPaddingPlacement(padding: string): void {
	if (/[^=]/.test(padding)) {
		throw new SyntaxError("Base64 input has data after padding");
	}
	if (padding.length > 2) {
		throw new SyntaxError("Base64 input has too much padding");
	}
}

function createBase64DecodeCodec({
	variant = "base64",
}: Base64DecodeStreamOptions = {}): Codec<Base64InputChunk, Uint8Array> {
	const decoder = new TextDecoder();
	let partialGroup = "";
	let finished = false;

	/** Validates `chunk` and returns it after the characters kept so far. */
	const accept = (chunk: string): string => {
		const text = /\s/.test(chunk) ? chunk.replace(/[\t\n\f\r ]/g, "") : chunk;
		if (text === "") return partialGroup;
		if (finished) throw new SyntaxError("Base64 input has data after padding");
		assertBase64Chars(text, variant);

		const joined = partialGroup + text;
		const paddingStart = joined.indexOf("=");
		if (paddingStart !== -1) {
			assertPaddingPlacement(joined.slice(paddingStart));
			const paddedGroupEnd = paddingStart - (paddingStart % 4) + 4;
			if (joined.length > paddedGroupEnd) {
				throw new SyntaxError("Base64 input has data after padding");
			}
			finished = joined.length === paddedGroupEnd;
		}
		return joined;
	};

	return {
		transform(chunk, output) {
			const text = accept(
				typeof chunk === "string"
					? chunk
					: decoder.decode(chunk, { stream: true }),
			);
			const end = text.length - (text.length % 4);
			partialGroup = text.slice(end);
			if (end > 0) output.enqueue(decodeBase64(text.slice(0, end), variant));
		},
		flush(output) {
			const text = accept(decoder.decode());
			if (text === "") return;
			if (text.length === 1) {
				throw new SyntaxError("Base64 input has an incomplete final group");
			}
			if (text.includes("=")) {
				throw new SyntaxError(
					"Base64 padding is not aligned to a 4-char group",
				);
			}
			output.enqueue(decodeBase64(text, variant));
		},
	};
}

export class Base64EncodeStream extends TransformStream<Uint8Array, string> {
	constructor(options?: Base64EncodeStreamOptions) {
		super(createBase64EncodeCodec(options));
	}
}

export class Base64DecodeStream extends TransformStream<
	Base64InputChunk,
	Uint8Array
> {
	constructor(options?: Base64DecodeStreamOptions) {
		super(createBase64DecodeCodec(options));
	}
}

export function encodeBase64Stream(
	input: StreamSource<Uint8Array>,
	options?: Omit<Base64EncodeStreamOptions, "variant">,
): ReadableStream<string> {
	return readThrough(
		input,
		createBase64EncodeCodec({ ...options, variant: "base64" }),
	);
}

export function encodeBase64UrlStream(
	input: StreamSource<Uint8Array>,
	options?: Omit<Base64EncodeStreamOptions, "variant">,
): ReadableStream<string> {
	return readThrough(
		input,
		createBase64EncodeCodec({ ...options, variant: "base64url" }),
	);
}

export function decodeBase64Stream(
	input: ReadableStream<Base64InputChunk>,
	options?: Omit<Base64DecodeStreamOptions, "variant">,
): ReadableStream<Uint8Array> {
	return readThrough(
		input,
		createBase64DecodeCodec({ ...options, variant: "base64" }),
	);
}

export function decodeBase64UrlStream(
	input: ReadableStream<Base64InputChunk>,
	options?: Omit<Base64DecodeStreamOptions, "variant">,
): ReadableStream<Uint8Array> {
	return readThrough(
		input,
		createBase64DecodeCodec({ ...options, variant: "base64url" }),
	);
}
