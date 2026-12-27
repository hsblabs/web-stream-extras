import { concatBytes } from "../shared/binary";
import { type Codec, readThrough } from "../shared/codec";
import {
	decodeCOBSInto,
	encodeCOBSInto,
	maxEncodedCOBSLength,
	measureDecodedCOBS,
} from "./frame";

function encode(frame: Uint8Array, trailingBytes: number): Uint8Array {
	const encoded = new Uint8Array(
		maxEncodedCOBSLength(frame.length) + trailingBytes,
	);
	const length = encodeCOBSInto(frame, encoded) + trailingBytes;
	return length === encoded.length ? encoded : encoded.slice(0, length);
}

export const encodeCOBSFrame = (frame: Uint8Array): Uint8Array =>
	encode(frame, 0);

export const decodeCOBSFrame = (encodedFrame: Uint8Array): Uint8Array => {
	const frame = new Uint8Array(measureDecodedCOBS(encodedFrame));
	decodeCOBSInto(encodedFrame, frame);
	return frame;
};

const encodeDelimited = (frame: Uint8Array): Uint8Array => encode(frame, 1);

function createCOBSDecodeCodec(): Codec<Uint8Array, Uint8Array> {
	let partialFrame: Uint8Array[] = [];

	return {
		transform(chunk, output) {
			let start = 0;
			for (
				let end = chunk.indexOf(0);
				end !== -1;
				end = chunk.indexOf(0, start)
			) {
				let frame = chunk.subarray(start, end);
				start = end + 1;
				if (partialFrame.length > 0) {
					frame = concatBytes([...partialFrame, frame]);
					partialFrame = [];
				}
				output.enqueue(decodeCOBSFrame(frame));
			}
			if (start < chunk.length) partialFrame.push(chunk.subarray(start));
		},
		flush() {
			if (partialFrame.length > 0) {
				throw new Error(
					"Invalid COBS stream: unterminated frame at end of stream.",
				);
			}
		},
	};
}

export const createCOBSEncoderStream = (): TransformStream<
	Uint8Array,
	Uint8Array
> =>
	new TransformStream({
		transform(chunk, controller) {
			controller.enqueue(encodeDelimited(chunk));
		},
	});

export const createCOBSDecoderStream = (): TransformStream<
	Uint8Array,
	Uint8Array
> => new TransformStream(createCOBSDecodeCodec());

export const readCOBS = (
	source: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> => readThrough(source, createCOBSDecodeCodec());

export const writeCOBS = (
	sink: WritableStream<Uint8Array>,
): WritableStream<Uint8Array> => {
	const writer = sink.getWriter();

	return new WritableStream({
		write: (chunk) => writer.write(encodeDelimited(chunk)),
		close: () => writer.close(),
		abort: (reason) => writer.abort(reason),
	});
};
