import { decodeBase64, encodeBase64 } from "../shared/base64";
import { concatBytes, randomBytes } from "../shared/binary";

const IV_LENGTH = 12;
const STREAM_KEY_LENGTH = 32;

export function assertMasterKey(masterKey: CryptoKey): void {
	if (masterKey.algorithm.name !== "AES-GCM") {
		throw new Error("Master key must use AES-GCM");
	}
	for (const usage of ["encrypt", "decrypt"] as const) {
		if (!masterKey.usages.includes(usage)) {
			throw new Error(`Master key must allow ${usage}`);
		}
	}
}

export async function createWrappedStreamKey(
	masterKey: CryptoKey,
): Promise<string> {
	const iv = new Uint8Array(randomBytes(IV_LENGTH));
	const wrapped = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv },
		masterKey,
		new Uint8Array(randomBytes(STREAM_KEY_LENGTH)),
	);
	return encodeBase64(
		concatBytes([iv, new Uint8Array(wrapped)]),
		"base64url",
		true,
	);
}

export async function unwrapStreamKey(
	masterKey: CryptoKey,
	encryptedStreamKey: string,
): Promise<Uint8Array> {
	let payload: Uint8Array<ArrayBuffer>;
	try {
		payload = new Uint8Array(
			decodeBase64(
				encryptedStreamKey
					.replaceAll("+", "-")
					.replaceAll("/", "_")
					.replace(/=+$/, ""),
				"base64url",
			),
		);
	} catch (cause) {
		throw new Error("Encrypted stream key is not valid base64url", { cause });
	}
	if (payload.length <= IV_LENGTH) {
		throw new Error("Encrypted stream key payload is too small");
	}

	const streamKey = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: payload.subarray(0, IV_LENGTH) },
		masterKey,
		payload.subarray(IV_LENGTH),
	);
	if (streamKey.byteLength !== STREAM_KEY_LENGTH) {
		throw new Error("Encrypted stream key must decrypt to 32 bytes");
	}
	return new Uint8Array(streamKey);
}
