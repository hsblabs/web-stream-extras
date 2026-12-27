import { concatBytes } from "../shared/binary";
import { readChunks, tEXt } from "./chunks";
import { isPayloadChunk, PayloadReader } from "./payload";

async function* readPayload(
	reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<Uint8Array, void, void> {
	const payload = new PayloadReader();
	const chunks = readChunks(reader, (type) => type === tEXt);

	for await (const { type, chunk } of chunks) {
		if (!isPayloadChunk(type, chunk)) continue;
		const data = payload.read(chunk);
		if (data) yield data;
	}
	payload.assertComplete();
}

async function* readWholePayload(
	reader: ReadableStreamDefaultReader<Uint8Array>,
): AsyncGenerator<Uint8Array, void, void> {
	const parts: Uint8Array[] = [];
	for await (const data of readPayload(reader)) parts.push(data);
	yield concatBytes(parts);
}

function readableFromPNG(
	png: ReadableStream<Uint8Array>,
	read: (
		reader: ReadableStreamDefaultReader<Uint8Array>,
	) => AsyncGenerator<Uint8Array, void, void>,
): ReadableStream<Uint8Array> {
	const reader = png.getReader();
	const output = read(reader);

	return new ReadableStream(
		{
			async pull(controller) {
				try {
					const { done, value } = await output.next();
					if (done) controller.close();
					else controller.enqueue(value);
				} catch (error) {
					reader.cancel(error).catch(() => {});
					throw error;
				}
			},
			cancel: (reason) => reader.cancel(reason).catch(() => {}),
		},
		{ highWaterMark: 0 },
	);
}

/**
 * Extracts the embedded payload as a single chunk, and only after all of it has
 * been validated.
 */
export function extractPNGTextChunk(
	png: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
	return readableFromPNG(png, readWholePayload);
}

/**
 * Extracts the embedded payload while it arrives. Payload bytes may be emitted
 * before the stream fails because the rest of the PNG turns out to be invalid.
 */
export function streamPNGTextChunk(
	png: ReadableStream<Uint8Array>,
): ReadableStream<Uint8Array> {
	return readableFromPNG(png, readPayload);
}
