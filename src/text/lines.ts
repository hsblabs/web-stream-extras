import { type Codec, readThrough, type StreamSource } from "../shared/codec";
import { LineReader } from "../shared/lines";
import type { TextDecodeStreamOptions, TextInputChunk } from "./codec";

export interface LineSplitStreamOptions extends TextDecodeStreamOptions {
	keepLineBreaks?: boolean;
	maxLineChars?: number;
}

export interface LineJoinStreamOptions {
	lineBreak?: string;
}

function createLineSplitCodec(
	options: LineSplitStreamOptions = {},
): Codec<TextInputChunk, string> {
	const lines = new LineReader(options, "Line");
	const { keepLineBreaks = false } = options;

	return {
		transform(chunk, output) {
			lines.push(chunk, (line, lineBreak) => {
				output.enqueue(keepLineBreaks ? line + lineBreak : line);
			});
		},
		flush(output) {
			const line = lines.checkSize(lines.end());
			if (line !== "") output.enqueue(line);
		},
	};
}

function createLineJoinCodec({
	lineBreak = "\n",
}: LineJoinStreamOptions = {}): Codec<string, string> {
	return {
		transform(line, output) {
			output.enqueue(`${line}${lineBreak}`);
		},
	};
}

export class LineSplitStream extends TransformStream<TextInputChunk, string> {
	constructor(options?: LineSplitStreamOptions) {
		super(createLineSplitCodec(options));
	}
}

export class LineJoinStream extends TransformStream<string, string> {
	constructor(options?: LineJoinStreamOptions) {
		super(createLineJoinCodec(options));
	}
}

export function splitLinesStream(
	input: ReadableStream<TextInputChunk>,
	options?: LineSplitStreamOptions,
): ReadableStream<string> {
	return readThrough(input, createLineSplitCodec(options));
}

export function joinLinesStream(
	input: StreamSource<string>,
	options?: LineJoinStreamOptions,
): ReadableStream<string> {
	return readThrough(input, createLineJoinCodec(options));
}
