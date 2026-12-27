import { type Codec, readThrough, type StreamSource } from "../shared/codec";
import type { LineInputChunk } from "../shared/lines";

export type TextInputChunk = LineInputChunk;

export interface TextDecodeStreamOptions {
	encoding?: string;
	fatal?: boolean;
	ignoreBOM?: boolean;
}

function createTextDecodeCodec(
	options: TextDecodeStreamOptions = {},
): Codec<TextInputChunk, string> {
	const decoder = new TextDecoder(options.encoding, options);

	return {
		transform(chunk, output) {
			if (typeof chunk === "string") {
				output.enqueue(chunk);
				return;
			}
			const text = decoder.decode(chunk, { stream: true });
			if (text !== "") output.enqueue(text);
		},
		flush(output) {
			const text = decoder.decode();
			if (text !== "") output.enqueue(text);
		},
	};
}

function createTextEncodeCodec(): Codec<string, Uint8Array> {
	const encoder = new TextEncoder();
	let highSurrogate = "";

	return {
		transform(chunk, output) {
			let text = highSurrogate + chunk;
			highSurrogate = "";
			if (/[\ud800-\udbff]$/.test(text)) {
				highSurrogate = text.slice(-1);
				text = text.slice(0, -1);
			}
			if (text !== "" || chunk === "") output.enqueue(encoder.encode(text));
		},
		flush(output) {
			if (highSurrogate !== "") output.enqueue(encoder.encode(highSurrogate));
		},
	};
}

export class TextDecodeStream extends TransformStream<TextInputChunk, string> {
	constructor(options?: TextDecodeStreamOptions) {
		super(createTextDecodeCodec(options));
	}
}

export class TextEncodeStream extends TransformStream<string, Uint8Array> {
	constructor() {
		super(createTextEncodeCodec());
	}
}

export function decodeTextStream(
	input: ReadableStream<TextInputChunk>,
	options?: TextDecodeStreamOptions,
): ReadableStream<string> {
	return readThrough(input, createTextDecodeCodec(options));
}

export function encodeTextStream(
	input: StreamSource<string>,
): ReadableStream<Uint8Array> {
	return readThrough(input, createTextEncodeCodec());
}
