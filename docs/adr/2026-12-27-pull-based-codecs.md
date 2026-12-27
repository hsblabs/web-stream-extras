---
title: Pull-based codecs behind classes and helpers
date: 2026-12-27
status: accepted
agent: claude-opus-5-6
---

# Pull-based codecs behind classes and helpers

## Context

公開APIには`TransformStream`のsubclassと、`ReadableStream`を返すhelper関数がある。helperは`pipeThrough()`でsubclassへ流していたため、chunkごとに変換そのものより高いqueueとPromiseの費用を払っていた。iterable入力ではさらに中間の`ReadableStream`を挟んでいた。

## Decision

- 変換は`Codec`(`start` / `transform` / `flush`)として一度だけ書く。`Codec`はそのまま`TransformStream`のtransformerになる。
- helper関数は`readThrough()`で入力を直接pullする。同期iterableではPromiseを作らない。
- `readThrough()`は、エラー伝播・cancel・lock解放を`pipeThrough()`と同じにする。`codec.test.ts`は両者へ同じテストを適用する。
- iterableのcancelは、理由を`throw()`で伝えてから`return()`で閉じる。出力のcancelは入力の停止完了を待たない。
- 暗号recordは、Web Cryptoが呼び出し時に入力を同期的にcopyするという仕様に依存し、1つのbufferを使い回す。nonceは仕様違反時の被害が大きいためrecordごとに確保する。
- buildは機能ごとに1ファイルと共有chunk 1つにし、rootは機能entryを再exportする。

## Alternatives

- 全体を1ファイルにする: rootのimportは速くなるが、`extends TransformStream`を副作用とみなすbundlerでtree-shakingが効かず、1関数の利用で約10 KBになる。
- rootを自己完結した別bundleにする: rootとsubpathで`JSONLParseError`などのclassが別物になり、`instanceof`が壊れる。
- Node.jsの同期cryptoを使う: event loopを塞ぎ、browserと実装が分かれる。

## Consequences

- helperは入力を1件だけ先読みする。`write()`の完了を待ってから出力を読むcallerと、iterableの終端検出に必要である。
- text系のsubpath単体では、adapterの分だけbundleが約0.5 KB(gzip)増える。
