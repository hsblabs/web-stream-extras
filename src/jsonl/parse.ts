import { type Codec, type CodecOutput, readThrough } from "../shared/codec";
import { type LineInputChunk, LineReader } from "../shared/lines";

export type JSONLInputChunk = LineInputChunk;

export interface JSONLParseStreamOptions {
	reviver?: Parameters<typeof JSON.parse>[1];
	ignoreEmptyLines?: boolean;
	maxLineChars?: number;
	fatal?: boolean;
}

export class JSONLParseError extends SyntaxError {
	readonly lineNumber: number;
	readonly line: string;

	constructor({
		lineNumber,
		line,
		cause,
	}: {
		lineNumber: number;
		line: string;
		cause: unknown;
	}) {
		const reason = cause instanceof Error ? cause.message : String(cause);
		super(`Invalid JSONL at line ${lineNumber}: ${reason}`, { cause });

		this.name = "JSONLParseError";
		this.lineNumber = lineNumber;
		this.line = line;
	}
}

function createJSONLParseCodec<T>({
	reviver,
	ignoreEmptyLines = false,
	maxLineChars,
	fatal,
}: JSONLParseStreamOptions = {}): Codec<JSONLInputChunk, T> {
	const lines = new LineReader({ fatal, maxLineChars }, "JSONL line");
	let lineNumber = 0;

	const parseLine = (line: string): T => {
		try {
			if (line === "") throw new SyntaxError("Empty line is not valid JSONL");
			return JSON.parse(line, reviver);
		} catch (cause) {
			throw new JSONLParseError({ lineNumber, line, cause });
		}
	};

	const emitLine = (line: string, output: CodecOutput<T>): void => {
		lineNumber++;
		if (line === "" && ignoreEmptyLines) return;
		output.enqueue(parseLine(line));
	};

	return {
		transform(chunk, output) {
			lines.push(chunk, (line) => emitLine(line, output));
		},
		flush(output) {
			const text = lines.end();
			if (text === "") return;
			emitLine(lines.checkSize(text.replace(/\r$/, "")), output);
		},
	};
}

export class JSONLParseStream<T = unknown> extends TransformStream<
	JSONLInputChunk,
	T
> {
	constructor(options?: JSONLParseStreamOptions) {
		super(createJSONLParseCodec<T>(options));
	}
}

export function parseJSONLStream<T = unknown>(
	input: ReadableStream<JSONLInputChunk>,
	options?: JSONLParseStreamOptions,
): ReadableStream<T> {
	return readThrough(input, createJSONLParseCodec<T>(options));
}
