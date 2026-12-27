import { randomBytes } from "../shared/binary";
import { readThrough } from "../shared/codec";
import type { BinaryReadableStream } from "../shared/readable";
import { createDecryptionCodec, createEncryptionCodec } from "./codec";
import { SALT_LENGTH } from "./format";
import {
	assertMasterKey,
	createWrappedStreamKey,
	unwrapStreamKey,
} from "./stream-key";

const DEFAULT_RECORD_SIZE = 4 * 1024 * 1024;
const MAX_RECORD_SIZE = 0xffff_ffff;

export interface EncryptionStreamOptions {
	recordSize?: number;
	salt?: Uint8Array;
	maxInFlightRecords?: number;
}

export interface DecryptionStreamOptions {
	maxInFlightRecords?: number;
	maxRecordSize?: number;
}

export interface WebCryptoStream {
	createStreamKey(): Promise<string>;
	decrypt(
		encryptedStreamKey: string,
		input: BinaryReadableStream,
		options?: DecryptionStreamOptions,
	): Promise<BinaryReadableStream>;
	encrypt(
		encryptedStreamKey: string,
		input: BinaryReadableStream,
		options?: EncryptionStreamOptions,
	): Promise<BinaryReadableStream>;
}

const encryptionCodec = (
	encKey: Uint8Array,
	{
		recordSize = DEFAULT_RECORD_SIZE,
		salt = randomBytes(SALT_LENGTH),
		maxInFlightRecords = 1,
	}: EncryptionStreamOptions = {},
) => createEncryptionCodec(encKey, { recordSize, salt, maxInFlightRecords });

const decryptionCodec = (
	encKey: Uint8Array,
	{
		maxRecordSize = MAX_RECORD_SIZE,
		maxInFlightRecords = 1,
	}: DecryptionStreamOptions = {},
) => createDecryptionCodec(encKey, { maxRecordSize, maxInFlightRecords });

export class EncryptionStream extends TransformStream<Uint8Array, Uint8Array> {
	constructor(encKey: Uint8Array, options?: EncryptionStreamOptions) {
		super(encryptionCodec(encKey, options));
	}
}

export class DecryptionStream extends TransformStream<Uint8Array, Uint8Array> {
	constructor(encKey: Uint8Array, options?: DecryptionStreamOptions) {
		super(decryptionCodec(encKey, options));
	}
}

export function encryptStream(
	encKey: Uint8Array,
	input: BinaryReadableStream,
	options?: EncryptionStreamOptions,
): BinaryReadableStream {
	return readThrough(input, encryptionCodec(encKey, options));
}

export function decryptStream(
	encKey: Uint8Array,
	input: BinaryReadableStream,
	options?: DecryptionStreamOptions,
): BinaryReadableStream {
	return readThrough(input, decryptionCodec(encKey, options));
}

export function webCryptoStream(masterKey: CryptoKey): WebCryptoStream {
	assertMasterKey(masterKey);

	return {
		createStreamKey: () => createWrappedStreamKey(masterKey),
		encrypt: async (encryptedStreamKey, input, options) =>
			encryptStream(
				await unwrapStreamKey(masterKey, encryptedStreamKey),
				input,
				options,
			),
		decrypt: async (encryptedStreamKey, input, options) =>
			decryptStream(
				await unwrapStreamKey(masterKey, encryptedStreamKey),
				input,
				options,
			),
	};
}
