export type StreamSource<T> =
	ReadableStream<T> | Iterable<T> | AsyncIterable<T>;

type MaybePromise<T> = T | Promise<T>;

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
	transform(chunk: I, output: CodecOutput<O>): MaybePromise<void>;
	flush?(output: CodecOutput<O>): MaybePromise<void>;
}

interface PullSource<T> {
	/** Whether `next()` returns results instead of promises. */
	isSync: boolean;
	next(): MaybePromise<IteratorResult<T, unknown>>;
	cancel(reason: unknown): Promise<unknown>;
	release(): void;
	/** Settles when the input ends by itself; iterators cannot tell. */
	closed?: Promise<unknown>;
}

function openSource<T>(source: StreamSource<T>): PullSource<T> {
	if ("getReader" in Object(source)) {
		const reader = (source as ReadableStream<T>).getReader();
		// Like the queue of a `TransformStream`, this lets the producer finish a
		// write before anybody reads the output.
		const readAhead = () => {
			const read = reader.read() as Promise<IteratorResult<T, unknown>>;
			read.catch(() => {});
			return read;
		};
		let ahead = readAhead();
		return {
			isSync: false,
			next() {
				const read = ahead;
				ahead = readAhead();
				return read;
			},
			cancel: (reason) => reader.cancel(reason),
			release: () => reader.releaseLock(),
			closed: reader.closed,
		};
	}

	const iterable = source as Partial<AsyncIterable<T>> & Iterable<T>;
	const asyncIterator = iterable[Symbol.asyncIterator]?.();
	const iterator = asyncIterator ?? iterable[Symbol.iterator]();
	return {
		isSync: asyncIterator === undefined,
		next: () => iterator.next(),
		async cancel(reason) {
			try {
				await iterator.throw?.(reason);
			} finally {
				await iterator.return?.();
			}
		},
		release() {},
	};
}

const isThenable = <T>(value: T | PromiseLike<T>): value is PromiseLike<T> =>
	typeof (value as PromiseLike<T> | undefined)?.then === "function";

/** Equivalent to `source.pipeThrough(new TransformStream(codec))`. */
export function readThrough<I, O>(
	source: StreamSource<I>,
	codec: Codec<I, O>,
): ReadableStream<O> {
	const input = openSource(source);
	let controller: ReadableStreamDefaultController<O>;
	let isPulling = false;
	let isReading = false;
	let inputClosed = false;
	let emitted = false;
	let ended = false;

	const cancelInput = async (reason: unknown): Promise<void> => {
		ended = true;
		try {
			await input.cancel(reason);
		} catch {
			// `pipeThrough()` does not report this either.
		}
		input.release();
	};

	const output: CodecOutput<O> = {
		enqueue(chunk) {
			if (ended) return;
			emitted = true;
			controller.enqueue(chunk);
		},
		error(reason) {
			if (ended) return;
			controller.error(reason);
			void cancelInput(reason);
		},
	};

	const close = (): void => {
		if (ended) return;
		ended = true;
		controller.close();
		input.release();
	};

	/** The input failed by itself, so there is nothing to cancel. */
	const failInput = (error: unknown): void => {
		if (ended) return;
		ended = true;
		controller.error(error);
		input.release();
	};

	const fail = (error: unknown): void => {
		if (isReading) failInput(error);
		else output.error(error);
	};

	const accept = (result: IteratorResult<I, unknown>): MaybePromise<void> => {
		if (ended) return;
		if (!result.done) return codec.transform(result.value, output);
		const flushed = codec.flush?.(output);
		return flushed ? flushed.then(close) : close();
	};

	/** Resolves once there is output; `pull()` is not called again before. */
	const pullAsync = async (pending?: Promise<void>): Promise<void> => {
		isPulling = true;
		try {
			if (pending) await pending;
			while ((!emitted || inputClosed) && !ended) {
				isReading = true;
				const result = await input.next();
				isReading = false;
				const accepted = accept(result);
				if (accepted) await accepted;
			}
		} catch (error) {
			fail(error);
		}
		isPulling = false;
	};

	// Report the end of the input even if nobody is reading the output.
	input.closed?.then(() => {
		inputClosed = true;
		if (!isPulling && !ended) void pullAsync();
	}, failInput);

	/** Avoids a promise per chunk, which costs more than most conversions. */
	const pullSync = (): MaybePromise<void> => {
		try {
			while (!emitted && !ended) {
				isReading = true;
				const result = input.next() as IteratorResult<
					I | PromiseLike<I>,
					unknown
				>;
				isReading = false;
				const accepted =
					!result.done && isThenable(result.value)
						? Promise.resolve(result.value).then((value) => accept({ value }))
						: accept(result as IteratorResult<I, unknown>);
				if (accepted) return pullAsync(accepted);
			}
		} catch (error) {
			fail(error);
		}
	};

	return new ReadableStream<O>(
		{
			start(streamController) {
				controller = streamController;
				codec.start?.(output);
			},
			pull() {
				if (isPulling) return;
				emitted = false;
				return input.isSync ? pullSync() : pullAsync();
			},
			cancel(reason) {
				// An input may take forever to stop, for example an idle generator.
				void cancelInput(reason);
			},
		},
		// Only reading ahead reveals the end of an iterator.
		{ highWaterMark: input.closed ? 0 : 1 },
	);
}
