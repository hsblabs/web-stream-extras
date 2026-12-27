export type LineInputChunk = string | Uint8Array;

export interface LineReaderOptions {
	encoding?: string;
	fatal?: boolean;
	ignoreBOM?: boolean;
	maxLineChars?: number;
}

/** Finds lines in text or byte chunks, scanning every character only once. */
export class LineReader {
	#decoder: TextDecoder;
	#label: string;
	#maxLineChars: number;
	#partial = "";

	constructor(options: LineReaderOptions, label: string) {
		const { maxLineChars = Number.POSITIVE_INFINITY } = options;
		if (!(maxLineChars >= 0)) {
			throw new RangeError(
				`maxLineChars must be zero or greater: ${maxLineChars}`,
			);
		}
		this.#decoder = new TextDecoder(options.encoding, options);
		this.#maxLineChars = maxLineChars;
		this.#label = label;
	}

	push(
		chunk: LineInputChunk,
		onLine: (line: string, lineBreak: "\n" | "\r\n") => void,
	): void {
		const text =
			typeof chunk === "string"
				? chunk
				: this.#decoder.decode(chunk, { stream: true });
		let start = 0;
		for (
			let end = text.indexOf("\n");
			end !== -1;
			end = text.indexOf("\n", start)
		) {
			const line = this.#partial + text.slice(start, end);
			this.#partial = "";
			start = end + 1;
			if (line.endsWith("\r")) {
				onLine(this.checkSize(line.slice(0, -1)), "\r\n");
			} else {
				onLine(this.checkSize(line), "\n");
			}
		}
		this.#partial += text.slice(start);
		if (this.#partial.length > this.#maxLineChars) {
			// The LF that turns a trailing CR into a line break may still arrive.
			this.checkSize(this.#partial.replace(/\r$/, ""));
		}
	}

	/** Returns the text after the last line break, without checking its size. */
	end(): string {
		const text = this.#partial + this.#decoder.decode();
		this.#partial = "";
		return text;
	}

	checkSize(line: string): string {
		if (line.length > this.#maxLineChars) {
			throw new RangeError(
				`${this.#label} exceeded maxLineChars: ${line.length} > ${this.#maxLineChars}`,
			);
		}
		return line;
	}
}
