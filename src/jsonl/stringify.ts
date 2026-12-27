import { type Codec, readThrough, type StreamSource } from "../shared/codec";

export interface JSONLStringifyStreamOptions {
	replacer?: Parameters<typeof JSON.stringify>[1];
}

function stringifyLine(
	value: unknown,
	{ replacer }: JSONLStringifyStreamOptions,
): string {
	const json = JSON.stringify(value, replacer);
	if (json === undefined) {
		throw new TypeError("Value is not representable as JSON");
	}
	return `${json}\n`;
}

function createJSONLStringifyCodec<T>(
	options: JSONLStringifyStreamOptions = {},
): Codec<T, string> {
	return {
		transform(value, output) {
			output.enqueue(stringifyLine(value, options));
		},
	};
}

function createJSONLEncodeCodec<T>(
	options: JSONLStringifyStreamOptions = {},
): Codec<T, Uint8Array> {
	const encoder = new TextEncoder();

	return {
		transform(value, output) {
			output.enqueue(encoder.encode(stringifyLine(value, options)));
		},
	};
}

export class JSONLStringifyStream<T = unknown> extends TransformStream<
	T,
	string
> {
	constructor(options?: JSONLStringifyStreamOptions) {
		super(createJSONLStringifyCodec<T>(options));
	}
}

export class JSONLEncodeStream<T = unknown> extends TransformStream<
	T,
	Uint8Array
> {
	constructor(options?: JSONLStringifyStreamOptions) {
		super(createJSONLEncodeCodec<T>(options));
	}
}

export function stringifyJSONLStream<T>(
	input: StreamSource<T>,
	options?: JSONLStringifyStreamOptions,
): ReadableStream<string> {
	return readThrough(input, createJSONLStringifyCodec<T>(options));
}

export function encodeJSONLStream<T>(
	input: StreamSource<T>,
	options?: JSONLStringifyStreamOptions,
): ReadableStream<Uint8Array> {
	return readThrough(input, createJSONLEncodeCodec<T>(options));
}
