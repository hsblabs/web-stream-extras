import { growBuffer } from "../shared/binary";

/**
 * Regroups chunks into records of `recordLength` bytes. A record is only
 * emitted once a later byte or `end()` tells whether it is the last one.
 *
 * All records share one buffer, which is overwritten once the promise returned by
 * `emit` resolves. `spareBytes` are writable bytes after each record.
 */
export class RecordBuffer {
	#buffer = new Uint8Array(0);
	#length = 0;
	#recordLength: number;
	#spareBytes: number;

	constructor(recordLength: number, spareBytes = 0) {
		this.#recordLength = recordLength;
		this.#spareBytes = spareBytes;
	}

	/** Returns a promise only when `emit` was called. */
	push(
		chunk: Uint8Array,
		emit: (buffer: Uint8Array<ArrayBuffer>, length: number) => Promise<void>,
	): Promise<void> | undefined {
		if (this.#length + chunk.length <= this.#recordLength) {
			this.#append(chunk);
			return undefined;
		}
		return this.#pushAcrossRecords(chunk, emit);
	}

	/** Returns the last record, which is empty only if nothing was pushed. */
	end(): { buffer: Uint8Array<ArrayBuffer>; length: number } {
		return { buffer: this.#buffer, length: this.#length };
	}

	async #pushAcrossRecords(
		chunk: Uint8Array,
		emit: (buffer: Uint8Array<ArrayBuffer>, length: number) => Promise<void>,
	): Promise<void> {
		let start = 0;
		while (start < chunk.length) {
			if (this.#length === this.#recordLength) {
				this.#length = 0;
				await emit(this.#buffer, this.#recordLength);
			}
			const end = start + this.#recordLength - this.#length;
			this.#append(chunk.subarray(start, end));
			start = end;
		}
	}

	#append(bytes: Uint8Array): void {
		const length = this.#length + bytes.length;
		this.#buffer = growBuffer(
			this.#buffer,
			this.#length,
			length + this.#spareBytes,
			this.#recordLength + this.#spareBytes,
		);
		this.#buffer.set(bytes, this.#length);
		this.#length = length;
	}
}
