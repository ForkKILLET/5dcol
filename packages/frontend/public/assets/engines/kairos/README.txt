Kairos browser analysis engine
==============================

Engine: FirePlank/5d-chess-engine b2c36c983684321e30ba480b1b6ac72aba47d2f2
WASM wrapper/build: FirePlank/5d-chess-lab 8a3e9931a182cff1039a9526cd941b2586e5eb5d
Upstream binary: https://fireplank.github.io/5d-chess-lab/kairos-server.wasm
Retrieved: 2026-11-05
Target: wasm32-wasip1 (single-threaded, no shared memory)
Unmodified binary SHA-256:
4649116fe38c6ce20fe927ef9e735f6c5659fec6a0b42d11c73d7efc74bafe61

Kairos and its upstream WASM wrapper are GPL-3.0-only. See LICENSE.txt and
NOTICE.txt. No warranty is provided. 5DCOL's original source has its own MIT
license; that does not relicense this third-party engine.

Corresponding source is served alongside the binary:
  source/engine.tar.gz (engine, including notices and evaluation data)
  source/lab.tar.gz    (wrapper, Cargo.lock, .cargo/config.toml and build scripts)

Source archive SHA-256:
engine.tar.gz: 59a52d301c18d03360e5e40f4194a4053e55bdca8a383eb345577351cdcd6102
lab.tar.gz:    2e596c51681a8d808959e62e34bd9327f6a6f5d445fe61c6fc4e706385a13276

Rebuilding the upstream binary requires Rust/Cargo and the wasm32-wasip1 target.
Extract lab.tar.gz and, in the extracted lab directory, run:
  rustup target add wasm32-wasip1
  cargo wasm-server --locked
The engine dependency is pinned by Cargo.lock to the commit above. The same
engine source is also in engine.tar.gz, for offline inspection/modification.
Output: target/wasm32-wasip1/release/kairos_wasm.wasm
Consult the included .cargo/config.toml and .github/workflows/pages.yml for the
original stack/linker flags and publication procedure. Byte-identical output
also depends on the Rust/LLVM toolchain used upstream.

Do not replace only kairos.wasm from the moving upstream URL. Update the engine
and wrapper commits, matching source archives, notices, checksums and the pinned
build descriptor in src/analysis/kairos/build.ts together, then run the protocol,
WASI and browser tests.
