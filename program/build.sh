#!/bin/sh
# Compiles the bridge and the mine with Anza's platform-tools v1.59, in program format 3: Solana's devnet no longer installs format 0. Set ZUNE_TOOLS if they live elsewhere.
# The finished files go to target/sbpf-solana-solana/release, where everything else looks for them. Local folder names are kept out of them.
T="${ZUNE_TOOLS:-$HOME/.zune-tools/platform-tools-v1.59}"; export PATH="$T/rust/bin:$T/llvm/bin:$PATH"; cd "$(dirname "$0")" || exit 1
H="$HOME"; command -v cygpath >/dev/null && H="$(cygpath -w "$HOME")"; O=target/sbpf-solana-solana/release
CARGO_TARGET_SBPFV3_SOLANA_SOLANA_LINKER="$T/llvm/bin/ld.lld" RUSTFLAGS="--remap-path-prefix=$H=home" cargo build --release --workspace --target sbpfv3-solana-solana "$@" && mkdir -p $O && cp target/sbpfv3-solana-solana/release/zune_*.so $O/ && ls -la $O/*.so
