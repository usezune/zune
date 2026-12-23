#!/bin/sh
# Compiles the bridge and the mine with Anza's platform-tools v1.59. Set ZUNE_TOOLS if they live elsewhere.
T="${ZUNE_TOOLS:-$HOME/.zune-tools/platform-tools-v1.59}"; export PATH="$T/rust/bin:$T/llvm/bin:$PATH"; cd "$(dirname "$0")" || exit 1
CARGO_TARGET_SBPF_SOLANA_SOLANA_LINKER="$T/llvm/bin/ld.lld" cargo build --release --workspace --target sbpf-solana-solana "$@" && ls -la target/sbpf-solana-solana/release/*.so
