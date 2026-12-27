---
"@hsblabs/web-stream-extras": minor
---

Rebuild the internals around pull-based codecs. The public API and the encryption and PNG formats are unchanged.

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
