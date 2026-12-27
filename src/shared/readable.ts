import { concatBytes } from "./binary";

export type BinaryReadableStream = ReadableStream<Uint8Array>;

export function readableFromChunks<T>(chunks: T | T[]): ReadableStream<T> {
	const queue = Array.isArray(chunks) ? chunks : [chunks];

	return new ReadableStream({
		start(controller) {
			for (const chunk of queue) {
				controller.enqueue(chunk);
			}
			controller.close();
		},
	});
}

export async function readAllChunks<T>(
	stream: ReadableStream<T>,
): Promise<T[]> {
	const reader = stream.getReader();
	const chunks: T[] = [];

	while (true) {
		const { done, value } = await reader.read();
		if (done) return chunks;
		chunks.push(value);
	}
}

export async function readAllBytes(
	stream: BinaryReadableStream,
): Promise<Uint8Array> {
	return concatBytes(await readAllChunks(stream));
}
