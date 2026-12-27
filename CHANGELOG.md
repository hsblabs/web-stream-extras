# @hsblabs/web-stream-extras

## 0.7.0

### Minor Changes

- 52a1195: Rebuild the internals around pull-based codecs. The public API and the encryption and PNG formats are unchanged.
  
  Faster and smaller:
  
  - Function helpers such as `splitLinesStream()` and `decryptStream()` read their input directly instead of through a `TransformStream`.
  - base64 uses `Uint8Array.prototype.toBase64()` / `Uint8Array.fromBase64()` where available.
  - Encryption and decryption reuse one record buffer and read ahead while a record is processed.
  - `streamPNGTextChunk()` and `extractPNGTextChunk()` validate unrelated PNG chunks without buffering them.
  
  Fixed:
  
  - Long lines, COBS frames and base64 chunks no longer take quadratic time.
  - `readAllBytes()` and `extractPNGTextChunk()` no longer overflow the stack with many chunks.
  - `TextEncodeStream` encodes surrogate pairs that are split between chunks.
  - `maxLineChars` no longer counts a CR whose LF arrives in the next chunk, and rejects `NaN` and negative values.
  - Canceling a helper also closes sync generators and iterators without `throw()`.
  - `encodeTextStream()` and other iterable inputs accept plain strings.
  - `randomBytes()` supports more than 65,536 bytes.
  - `ByteQueue` rejects lengths that are not non-negative integers.
  - Encryption and decryption are not affected by wiping the key after the stream was created.
  - Canceling or aborting a PNG writer promptly cancels both the payload and the PNG source. Without a reason, `abort()` now reports an `AbortError`.
  
  Chunking that was never specified has changed: base64 decoding emits one chunk per input chunk instead of one per 3 bytes and the PNG writer always fills its 32 KiB segments, so small writes are emitted once a segment is full or the payload ends.

## 0.6.0

### Minor Changes

- a4fb76a: Improve encrypted stream latency and record-copy efficiency, and add opt-in ordered record concurrency and decryption record-size limits.

## 0.5.2

### Patch Changes

- 4aec883: refactor: replace ByteQueue class with createByteQueue function for improved instantiation
- 9ad56dd: refactor: consolidate shared module exports and reorganize internal file structure

## 0.5.1

### Patch Changes

- 229dccd: chore: refactor type checks to use isInstance and isError utility functions
- a64efc5: chore: upgrade @biomejs/biome to 2.4.13 and typescript to 6.0.3

## 0.5.0

### Minor Changes

- d072a31: Add PNG text chunk and COBS stream APIs

  - `createPNGTextChunkWriter` — embed arbitrary binary payloads into PNG tEXt chunks as a transform stream
  - `extractPNGTextChunk` — extract a payload from a PNG tEXt chunk (all-at-once)
  - `streamPNGTextChunk` — stream-extract a payload from a PNG tEXt chunk segment by segment
  - `encodeCOBSFrame` / `decodeCOBSFrame` — frame-level COBS encode/decode
  - `createCOBSEncoderStream` / `createCOBSDecoderStream` — COBS transform streams
  - `writeCOBS` / `readCOBS` — high-level COBS pipe helpers

## 0.4.0

### Minor Changes

- 37b85e4: Add a `base64` subpath with streaming base64 and base64url encode/decode helpers.
- 0507b56: Add a `text` subpath with text encode/decode helpers and line split/join streams.

## 0.3.0

### Minor Changes

- Add JSONL Web Streams API and Changesets release automation.
