Kairos browser analysis engine
==============================

Engine: FirePlank/5d-chess-engine 46539b029d986bd2683d2a8098bee699b853c3f4 (2.2.5)
WASM wrapper/build: FirePlank/5d-chess-lab e3e31c36b3a48ff1e69edab8510da3e04c621651
Upstream binary: https://fireplank.github.io/5d-chess-lab/kairos-server.wasm
Retrieved: 2026-12-16
Target: wasm32-wasip1 (single-threaded, SIMD, no shared memory)
Unmodified binary SHA-256:
f0bf7ff8de6b808eb890fdb48d68340e6f2d731e428777898906e32ecda22976

Kairos and its upstream WASM wrapper are GPL-3.0-only. See LICENSE.txt and
NOTICE.txt. No warranty is provided. 5DCOL's original source has its own MIT
license; that does not relicense this third-party engine.

Corresponding source is served alongside the binary:
  source/engine.tar.gz (engine, including notices and evaluation data)
  source/lab.tar.gz    (wrapper, Cargo.lock, .cargo/config.toml and build scripts)

Source archive SHA-256:
engine.tar.gz: 12c6f7e6730900ee5c118c2e38ece336facc5ad8ac735f377d15ff0557856cdc
lab.tar.gz:    eb15a98cf0b9d54851de55c05ff7494da83e3112e724cf36dc1b00055363212c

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
