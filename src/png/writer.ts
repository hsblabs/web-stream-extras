import { IEND, readChunks } from "./chunks";
import { isPayloadChunk, PayloadWriter } from "./payload";

export interface PNGTextChunkWriteOptions {
	onExisting?: "error" | "replace";
}

export interface PNGTextChunkWriter {
	writable: WritableStream<Uint8Array>;
	readable: ReadableStream<Uint8Array>;
}

/**
 * Embeds the bytes written to `writable` into `png`. `readable` can be consumed
 * before, while or after the payload is written; until it is, output is buffered.
 */
export function createPNGTextChunkWriter(
	png: ReadableStream<Uint8Array>,
	{ onExisting = "error" }: PNGTextChunkWriteOptions = {},
): PNGTextChunkWriter {
	const reader = png.getReader();
	const source = readChunks(reader);
	const payload = new PayloadWriter();
	let output: ReadableStreamDefaultController<Uint8Array>;
	let input: WritableStreamDefaultController;
	let iend: Uint8Array | undefined;
	let forwarding: Promise<void> | undefined;
	let failure: { reason: unknown } | undefined;

	const emit = (chunk: Uint8Array): void => output.enqueue(chunk);

	const fail = async (reason: unknown): Promise<void> => {
		if (failure) return;
		failure = { reason: reason ?? new Error("PNG stream was canceled") };
		output.error(failure.reason);
		// An aborted writable errors by itself, and `abort()` must still resolve.
		if (!input.signal.aborted) input.error(failure.reason);
		await reader.cancel(failure.reason).catch(() => {});
	};

	const failOnError = async (run: () => Promise<void>): Promise<void> => {
		try {
			await run();
		} catch (error) {
			void fail(error);
			throw failure?.reason;
		}
	};

	const forwardNextChunk = async (): Promise<void> => {
		while (!iend) {
			const { value } = await source.next();
			if (!value) return;
			if (value.type === IEND) {
				iend = value.chunk;
			} else if (!isPayloadChunk(value.type, value.chunk)) {
				emit(value.chunk);
				return;
			} else if (onExisting === "error") {
				throw new Error("PNG already contains an embedded payload");
			}
		}
	};

	/** Both sides may ask for the next chunk; they then wait for the same one. */
	const forwardChunk = (): Promise<void> => {
		// A failure is kept, so that whoever asks next sees it too.
		forwarding ??= forwardNextChunk().then(() => {
			forwarding = undefined;
		});
		return forwarding;
	};

	const forwardSource = async (): Promise<void> => {
		while (!iend) await forwardChunk();
	};

	const readable = new ReadableStream<Uint8Array>(
		{
			start(controller) {
				output = controller;
			},
			pull: () => failOnError(forwardChunk),
			cancel: fail,
		},
		{ highWaterMark: 0 },
	);

	const writable = new WritableStream<Uint8Array>({
		start(controller) {
			input = controller;
			// Unlike `abort()`, the signal does not wait for a pending write.
			controller.signal.addEventListener("abort", () => {
				void fail(controller.signal.reason);
			});
		},
		write: (chunk) =>
			failOnError(async () => {
				if (iend) {
					payload.push(chunk, emit);
					return;
				}
				// The caller may reuse its buffer while the source is read.
				const copy = chunk.slice();
				await forwardSource();
				payload.push(copy, emit);
			}),
		close: () =>
			failOnError(async () => {
				await forwardSource();
				payload.end(emit);
				emit(iend as Uint8Array);
				output.close();
			}),
	});

	return { readable, writable };
}
