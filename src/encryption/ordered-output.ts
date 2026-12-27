import type { CodecOutput } from "../shared/codec";

export function assertMaxInFlightRecords(value: number): void {
	if (!Number.isInteger(value) || value < 1) {
		throw new Error("Maximum in-flight records must be a positive integer");
	}
}

/** Emits the results of concurrent jobs, or their first error, in job order. */
export class OrderedOutput<T> {
	#inFlight: Promise<void>[] = [];
	#last: Promise<void> = Promise.resolve();
	#limit: number;
	#output: CodecOutput<T>;

	constructor(maxInFlight: number, output: CodecOutput<T>) {
		this.#limit = maxInFlight;
		this.#output = output;
	}

	/**
	 * Starts `job` once fewer than `maxInFlight` earlier jobs are unfinished, and
	 * resolves without waiting for its result. Rejects if an earlier job failed.
	 */
	async add(job: () => Promise<T>): Promise<void> {
		if (this.#inFlight.length === this.#limit) await this.#inFlight.shift();

		const result = job();
		result.catch(() => {});
		this.#last = this.#last.then(async () =>
			this.#output.enqueue(await result),
		);
		this.#last.catch((error) => this.#output.error(error));
		this.#inFlight.push(this.#last);
	}

	end(): Promise<void> {
		return this.#last;
	}
}
