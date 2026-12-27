# Pull-based codecs: before and after

"Before" is `fe9721e` (0.6.0 plus toolchain updates), "after" is the `refactor/pull-based-codecs` branch, both built with the same toolchain.

## Conditions

- Node.js v26.15.1, darwin/arm64, Apple M2, 24 GiB RAM, load average about 4 from other applications
- Time: `node bench/suite.ts --rounds=5 --only=time <before> <after>`. Each case runs in its own process, alternating builds; the value is the median of 5 process medians after 150 ms of warm-up.
- Allocation: `node bench/suite.ts --only=alloc <before> <after>`. Growth of `heapUsed` + `arrayBuffers` over one operation without garbage collection. "GC ran" marks rows where a collection made the value a lower bound. Node.js does not count Web Crypto results in `arrayBuffers`, so encryption rows exclude the output in both builds.
- Import: `node bench/suite.ts --only=import --rounds=5 <before> <after>`. Median of 20 fresh processes. An empty module takes 0.45 ms, and one `class extends TransformStream` 1.15 ms.

## Time

| time per operation (ms) | before | after | speedup |
| --- | ---: | ---: | ---: |
| root/readAllBytes 20k chunks | 3.404 | 3.408 | 1.00x |
| root/readableFromChunks 20k | 0.814 | 0.813 | 1.00x |
| root/byteQueue fragmented | 1.585 | 1.175 | 1.35x |
| text/split lines 64KiB chunks | 1.910 | 1.621 | 1.18x |
| text/split lines (class) | 1.905 | 1.796 | 1.06x |
| text/split one 128KiB line in 16B chunks | 27.135 | 1.170 | 23.19x |
| text/decode 1KiB chunks | 0.918 | 0.897 | 1.02x |
| text/encode iterable 50k | 24.169 | 11.771 | 2.05x |
| text/join array 50k | 20.619 | 7.225 | 2.85x |
| jsonl/parse 64KiB chunks | 5.387 | 5.188 | 1.04x |
| jsonl/encode array 20k | 14.385 | 8.391 | 1.71x |
| base64/encode 64KiB chunks | 45.161 | 0.312 | 144.54x |
| base64/decode 64KiB chunks | 51.572 | 1.064 | 48.46x |
| cobs/encodeFrame 64KiB | 0.410 | 0.123 | 3.33x |
| cobs/decodeFrame 64KiB | 0.174 | 0.011 | 16.09x |
| cobs/stream decode 64B frames | 9.704 | 5.247 | 1.85x |
| cobs/stream decode 32KiB frame in 16B chunks | 94.866 | 0.508 | 186.80x |
| png/write 1MiB payload | 22.820 | 4.187 | 5.45x |
| png/extract 1MiB payload | 18.774 | 2.240 | 8.38x |
| png/stream 1MiB payload | 18.723 | 2.211 | 8.47x |
| encryption/encrypt 64KiB records | 2.352 | 1.731 | 1.36x |
| encryption/decrypt 64KiB records | 2.394 | 1.767 | 1.35x |
| encryption/encrypt 4MiB records | 5.959 | 5.833 | 1.02x |
| encryption/decrypt 4MiB records | 5.079 | 4.689 | 1.08x |
| encryption/encrypt 64KiB records x4 | 1.313 | 1.367 | 0.96x |
| encryption/encrypt 64KiB record in 16B chunks | 1.437 | 0.990 | 1.45x |
| encryption/round-trip 128B message | 0.100 | 0.074 | 1.36x |

## Allocation

`encryption/round-trip 128B message` varies between runs; earlier runs showed 114 to 92 KiB.

| allocated per operation (KiB, JS heap + ArrayBuffer) | before | after | change |
| --- | ---: | ---: | ---: |
| root/readAllBytes 20k chunks | 14054.9 + 19.5 | 14053.6 + 19.5 | -0.0% |
| root/readableFromChunks 20k | 4629.9 + 0.0 | 4628.8 + 0.0 | -0.0% |
| root/byteQueue fragmented | 3970.1 + 1023.4 | 2465.3 + 1023.4 | -30.1% |
| text/split lines 64KiB chunks | 10862.8 + 0.0 | 8193.9 + 0.0 | -24.6% |
| text/split lines (class) | 10117.9 + 0.0 | 8185.0 + 0.0 | -19.1% |
| text/split one 128KiB line in 16B chunks | 90553.1 + 0.0 (GC ran) | 7463.9 + 0.0 | -91.8% |
| text/decode 1KiB chunks | 4910.6 + 0.0 | 6180.5 + 0.0 | 25.9% |
| text/encode iterable 50k | 94320.0 + 0.0 | 46937.2 + 0.0 | -50.2% |
| text/join array 50k | 84479.4 + 0.0 | 34406.0 + 0.0 | -59.3% |
| jsonl/parse 64KiB chunks | 9618.6 + 0.0 | 7853.2 + 0.0 | -18.4% |
| jsonl/encode array 20k | 43906.9 + 907.1 | 20334.4 + 907.1 | -52.6% |
| base64/encode 64KiB chunks | 139172.6 + 2688.1 | 8114.0 + 0.0 | -94.3% |
| base64/decode 64KiB chunks | 161982.2 + 0.0 | 70.2 + 1024.0 | -99.3% |
| cobs/encodeFrame 64KiB | 4531.7 + 64.1 | 10.7 + 128.4 | -97.0% |
| cobs/decodeFrame 64KiB | 1801.7 + 64.0 | 18.8 + 64.0 | -95.6% |
| cobs/stream decode 64B frames | 38548.6 + 5.0 | 12764.4 + 5.0 | -66.9% |
| cobs/stream decode 32KiB frame in 16B chunks | 2381.9 + 64.1 | 2183.3 + 64.1 | -8.1% |
| png/write 1MiB payload | 31134.6 + 10255.1 | 236.0 + 2180.4 | -94.2% |
| png/extract 1MiB payload | 26546.9 + 10766.0 | 495.1 + 3108.1 | -90.3% |
| png/stream 1MiB payload | 26545.9 + 9742.0 | 522.7 + 2084.1 | -92.8% |
| encryption/encrypt 64KiB records | 720.1 + 4097.7 | 604.6 + 65.8 | -86.1% |
| encryption/decrypt 64KiB records | 759.3 + 4097.6 | 596.1 + 129.7 | -85.1% |
| encryption/encrypt 4MiB records | 450.3 + 16384.2 (GC ran) | 305.8 + 8896.4 | -45.3% |
| encryption/decrypt 4MiB records | 565.8 + 16384.2 (GC ran) | 322.7 + 8896.1 (GC ran) | -45.6% |
| encryption/encrypt 64KiB records x4 | 924.4 + 4097.7 | 592.5 + 65.8 | -86.9% |
| encryption/encrypt 64KiB record in 16B chunks | 5882.9 + 64.2 | 3890.1 + 128.7 | -32.4% |
| encryption/round-trip 128B message | 595.9 + 0.4 | 89.5 + 0.8 | -84.9% |

## Import

| import (ms) | before | after | change |
| --- | ---: | ---: | ---: |
| index | 4.58 | 3.10 | -32.4% |
| base64/index | 2.04 | 1.39 | -31.9% |
| cobs/index | 1.12 | 0.87 | -22.0% |
| encryption/index | 2.21 | 1.48 | -33.3% |
| jsonl/index | 1.63 | 1.37 | -16.3% |
| png/index | 1.81 | 0.97 | -46.7% |
| text/index | 2.05 | 1.39 | -32.3% |

## Size

Bytes, minified / gzip, bundled with esbuild:

| import | before | after |
| --- | ---: | ---: |
| index: * | 24557/8205 | 21888/8056 |
| index: readAllBytes | 407/261 | 302/209 |
| index: splitLinesStream | 1166/557 | 3030/1361 |
| index: encryptStream | 5883/2421 | 5976/2520 |
| base64: * | 3181/1293 | 3887/1713 |
| cobs: * | 2656/1183 | 3108/1471 |
| cobs: encodeCOBSFrame | 190/154 | 304/231 |
| encryption: * | 8996/3374 | 7885/3181 |
| jsonl: * | 2265/1036 | 3575/1643 |
| png: * | 9147/3509 | 7647/3210 |
| text: * | 2014/889 | 3412/1512 |

| package | before | after |
| --- | ---: | ---: |
| JavaScript files in `dist` | 16 | 8 |
| JavaScript bytes in `dist` | 28116 | 23032 |
| Declaration bytes in `dist` | 12392 | 12102 |
| Runtime dependencies | 0 | 0 |
| Source lines without tests | 3181 | 2356 |
