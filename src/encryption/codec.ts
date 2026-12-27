import type { Codec } from "../shared/codec";
import {
	assertRecordSize,
	createHeader,
	DELIMITER_LENGTH,
	FINAL_DELIMITER,
	HEADER_SIZE,
	INTERMEDIATE_DELIMITER,
	readHeader,
	removePadding,
	SALT_LENGTH,
	TAG_LENGTH,
} from "./format";
import { assertMaxInFlightRecords, OrderedOutput } from "./ordered-output";
import { RecordBuffer } from "./record-buffer";
import {
	createRecordCipher,
	importStreamKey,
	type RecordCipher,
} from "./record-cipher";

export function createEncryptionCodec(
	encKey: Uint8Array,
	{
		recordSize,
		salt,
		maxInFlightRecords,
	}: { recordSize: number; salt: Uint8Array; maxInFlightRecords: number },
): Codec<Uint8Array, Uint8Array> {
	assertRecordSize(recordSize, "Record size");
	assertMaxInFlightRecords(maxInFlightRecords);
	const saltBytes = new Uint8Array(salt);
	if (saltBytes.byteLength !== SALT_LENGTH) {
		throw new Error(`Salt must be ${SALT_LENGTH} bytes`);
	}

	const header = createHeader(saltBytes, recordSize);
	const { version } = readHeader(header);
	const cipherReady = createRecordCipher(
		importStreamKey(encKey),
		saltBytes,
		version,
	);
	cipherReady.catch(() => {});
	const plaintext = new RecordBuffer(
		recordSize - TAG_LENGTH - DELIMITER_LENGTH,
		DELIMITER_LENGTH,
	);
	let records: OrderedOutput<Uint8Array>;

	const emit = async (
		buffer: Uint8Array<ArrayBuffer>,
		length: number,
		delimiter: number,
	): Promise<void> => {
		const cipher = await cipherReady;
		buffer[length] = delimiter;
		await records.add(() =>
			cipher
				.encrypt(buffer.subarray(0, length + DELIMITER_LENGTH))
				.then((ciphertext) => new Uint8Array(ciphertext)),
		);
	};

	return {
		start(output) {
			records = new OrderedOutput(maxInFlightRecords, output);
			output.enqueue(header);
		},
		transform: (chunk) =>
			plaintext.push(chunk, (buffer, length) =>
				emit(buffer, length, INTERMEDIATE_DELIMITER),
			),
		async flush() {
			await cipherReady;
			const { buffer, length } = plaintext.end();
			if (length > 0) await emit(buffer, length, FINAL_DELIMITER);
			await records.end();
		},
	};
}

export function createDecryptionCodec(
	encKey: Uint8Array,
	{
		maxRecordSize,
		maxInFlightRecords,
	}: { maxRecordSize: number; maxInFlightRecords: number },
): Codec<Uint8Array, Uint8Array> {
	assertMaxInFlightRecords(maxInFlightRecords);
	assertRecordSize(maxRecordSize, "Maximum record size");

	const streamKey = importStreamKey(encKey);
	streamKey.catch(() => {});
	const header = new Uint8Array(HEADER_SIZE);
	let headerLength = 0;
	let body: { ciphertext: RecordBuffer; cipher: RecordCipher } | undefined;
	let records: OrderedOutput<Uint8Array>;

	const openBody = async () => {
		const { salt, recordSize, version } = readHeader(header);
		if (recordSize > maxRecordSize) {
			throw new Error("Record size in header exceeds configured maximum");
		}
		body = {
			ciphertext: new RecordBuffer(recordSize),
			cipher: await createRecordCipher(streamKey, salt, version),
		};
	};

	const emit = (
		cipher: RecordCipher,
		record: Uint8Array<ArrayBuffer>,
		isLast: boolean,
	): Promise<void> =>
		records.add(() =>
			cipher
				.decrypt(record)
				.then((plaintext) => removePadding(new Uint8Array(plaintext), isLast)),
		);

	const pushBody = (chunk: Uint8Array) => {
		if (!body) return;
		const { ciphertext, cipher } = body;
		return ciphertext.push(chunk, (buffer, length) =>
			emit(cipher, buffer.subarray(0, length), false),
		);
	};

	return {
		start(output) {
			records = new OrderedOutput(maxInFlightRecords, output);
		},
		transform(chunk) {
			if (body) return pushBody(chunk);

			const bodyStart = Math.min(HEADER_SIZE - headerLength, chunk.length);
			header.set(chunk.subarray(0, bodyStart), headerLength);
			headerLength += bodyStart;
			if (headerLength < HEADER_SIZE) return;
			return openBody().then(() => pushBody(chunk.subarray(bodyStart)));
		},
		async flush() {
			if (!body) {
				if (headerLength === 0) return;
				throw new Error("Chunk too small for reading header");
			}
			const { buffer, length } = body.ciphertext.end();
			if (length > 0) {
				await emit(body.cipher, buffer.subarray(0, length), true);
			}
			await records.end();
		},
	};
}
