import { stringToBinary } from "../shared/binary";
import { type HeaderVersion, LEGACY_VERSION, TAG_LENGTH } from "./format";

const NONCE_LENGTH = 12;
const MAX_SEQUENCE = 0xffff_ffff;

/** AES-128-GCM with a nonce derived from the position of the record. */
export interface RecordCipher {
	encrypt(record: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>;
	decrypt(record: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>;
}

/** Copies `encKey` before returning, so the caller may wipe it. */
export function importStreamKey(encKey: Uint8Array): Promise<CryptoKey> {
	return crypto.subtle.importKey("raw", new Uint8Array(encKey), "HKDF", false, [
		"deriveKey",
		"deriveBits",
	]);
}

export async function createRecordCipher(
	streamKey: Promise<CryptoKey>,
	salt: Uint8Array<ArrayBuffer>,
	version: HeaderVersion,
): Promise<RecordCipher> {
	const hkdf = (purpose: string) => ({
		name: "HKDF",
		hash: "SHA-256",
		salt,
		info: new Uint8Array(
			stringToBinary(
				`Content-Encoding: aes128gcm${version === LEGACY_VERSION ? "" : purpose}\0`,
			),
		),
	});
	const baseKey = await streamKey;
	const [key, nonceBytes] = await Promise.all([
		crypto.subtle.deriveKey(
			hkdf(":key"),
			baseKey,
			{ name: "AES-GCM", length: 128 },
			false,
			["encrypt", "decrypt"],
		),
		crypto.subtle.deriveBits(hkdf(":nonce"), baseKey, NONCE_LENGTH * 8),
	]);

	const nonceBase = new Uint8Array(nonceBytes);
	const nonceCounter = new DataView(nonceBytes).getUint32(NONCE_LENGTH - 4);
	let sequence = 0;

	const nextParams = (): AesGcmParams => {
		if (sequence > MAX_SEQUENCE) {
			throw new Error("Record sequence number exceeds limit");
		}
		const iv = new Uint8Array(nonceBase);
		new DataView(iv.buffer).setUint32(
			NONCE_LENGTH - 4,
			nonceCounter ^ sequence,
		);
		sequence++;
		return { name: "AES-GCM", iv, tagLength: TAG_LENGTH * 8 };
	};

	return {
		encrypt: async (record) => crypto.subtle.encrypt(nextParams(), key, record),
		decrypt: async (record) => crypto.subtle.decrypt(nextParams(), key, record),
	};
}
