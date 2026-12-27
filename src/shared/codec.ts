export type StreamSource<T> =
	ReadableStream<T> | Iterable<T> | AsyncIterable<T>;

export interface CodecOutput<O> {
	enqueue(chunk: O): void;
	error(reason: unknown): void;
}

/**
 * A conversion that runs either as the transformer of a `TransformStream` or,
 * without the queues and promises of one, through `readThrough()`.
 */
export interface Codec<I, O> {
	start?(output: CodecOutput<O>): void;
	transform(chunk: I, output: CodecOutput<O>): void | Promise<void>;
	flush?(output: CodecOutput<O>): void | Promise<void>;
}

interface PullSource<T> {
	next(): Promise<IteratorResult<T, unknown>> | IteratorResult<T, unknown>;
	cancel(reason: unknown): Promise<unknown>;
	release(): void;
}

function openSource<T>(source: StreamSource<T>): PullSource<T> {
	if ("getReader" in Object(source)) {
		const reader = (source as ReadableStream<T>).getReader();
		return {
			next: () => reader.read() as Promise<IteratorResult<T, unknown>>,
			cancel: (reason) => reader.cancel(reason),
			release: () => reader.releaseLock(),
		};
	}

	const iterable = source as Partial<AsyncIterable<T>> & Iterable<T>;
	const iterator =
		iterable[Symbol.asyncIterator]?.() ?? iterable[Symbol.iterator]();
	return {
		next: () => iterator.next(),
		cancel: async () => iterator.return?.(),
		release() {},
	};
}

/** Equivalent to `source.pipeThrough(new TransformStream(codec))`. */
export function readThrough<I, O>(
	source: StreamSource<I>,
	codec: Codec<I, O>,
): ReadableStream<O> {
	const input = openSource(source);
	let ended = false;
	let emitted = false;

	const stopInput = async (reason: unknown): Promise<void> => {
		ended = true;
		try {
			await input.cancel(reason);
		} catch {
			// The output already reports `reason`; `pipeThrough()` drops this as well.
		}
		input.release();
	};

	const createOutput = (
		controller: ReadableStreamDefaultController<O>,
	): CodecOutput<O> => ({
		enqueue(chunk) {
			if (ended) return;
			emitted = true;
			controller.enqueue(chunk);
		},
		error(reason) {
			if (ended) return;
			controller.error(reason);
			void stopInput(reason);
		},
	});
	let output: CodecOutput<O>;

	return new ReadableStream<O>(
		{
			start(controller) {
				output = createOutput(controller);
				codec.start?.(output);
			},
			async pull(controller) {
				emitted = false;
				while (!emitted && !ended) {
					let result: IteratorResult<I, unknown>;
					let chunk: I;
					try {
						result = await input.next();
						// Sync iterables may hold promises.
						chunk = await (result.value as I);
					} catch (error) {
						if (ended) return;
						ended = true;
						input.release();
						throw error;
					}
					if (ended) return;

					try {
						if (result.done) {
							await codec.flush?.(output);
							if (ended) return;
							ended = true;
							input.release();
							controller.close();
							return;
						}
						const pending = codec.transform(chunk, output);
						if (pending) await pending;
					} catch (error) {
						output.error(error);
						return;
					}
				}
			},
			cancel: stopInput,
		},
		{ highWaterMark: 0 },
	);
}
