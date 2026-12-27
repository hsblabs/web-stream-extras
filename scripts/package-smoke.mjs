/** Checks the built package through its own `exports`, the way users import it. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";

const features = {
	base64: [
		"Base64DecodeStream",
		"Base64EncodeStream",
		"decodeBase64Stream",
		"decodeBase64UrlStream",
		"encodeBase64Stream",
		"encodeBase64UrlStream",
	],
	cobs: [
		"createCOBSDecoderStream",
		"createCOBSEncoderStream",
		"decodeCOBSFrame",
		"encodeCOBSFrame",
		"readCOBS",
		"writeCOBS",
	],
	encryption: [
		"DecryptionStream",
		"EncryptionStream",
		"decryptStream",
		"encryptStream",
		"webCryptoStream",
	],
	jsonl: [
		"JSONLEncodeStream",
		"JSONLParseError",
		"JSONLParseStream",
		"JSONLStringifyStream",
		"encodeJSONLStream",
		"parseJSONLStream",
		"stringifyJSONLStream",
	],
	png: [
		"createPNGTextChunkWriter",
		"extractPNGTextChunk",
		"streamPNGTextChunk",
	],
	text: [
		"LineJoinStream",
		"LineSplitStream",
		"TextDecodeStream",
		"TextEncodeStream",
		"decodeTextStream",
		"encodeTextStream",
		"joinLinesStream",
		"splitLinesStream",
	],
};
const rootOnly = [
	"binaryToString",
	"createByteQueue",
	"randomBytes",
	"readAllBytes",
	"readAllChunks",
	"readableFromChunks",
	"stringToBinary",
];

const root = await import("@hsblabs/web-stream-extras");
assert.deepEqual(
	Object.keys(root).sort(),
	[...rootOnly, ...Object.values(features).flat()].sort(),
);

for (const [name, exports] of Object.entries(features)) {
	const feature = await import(`@hsblabs/web-stream-extras/${name}`);
	assert.deepEqual(Object.keys(feature).sort(), [...exports].sort());
	for (const key of exports) {
		assert.equal(feature[key], root[key], `${name}: ${key} is duplicated`);
	}
}

const bytes = Uint8Array.of(0x11, 0x00, 0x22);
assert.deepEqual(
	await root.readAllBytes(
		root.decryptStream(
			bytes,
			root.encryptStream(bytes, new Blob([bytes]).stream()),
		),
	),
	bytes,
);

execFileSync(
	"pnpm",
	[
		"exec",
		"tsc",
		"--ignoreConfig",
		"--noEmit",
		"--strict",
		"--module",
		"nodenext",
		"--target",
		"es2022",
		"--lib",
		"es2023,dom",
		"dist/index.d.ts",
		...Object.keys(features).map((name) => `dist/${name}/index.d.ts`),
	],
	{ stdio: "inherit" },
);

process.stdout.write("package smoke test passed\n");
