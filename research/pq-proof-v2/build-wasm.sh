#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p wasm
for crate in reference p3-smoke; do
  cargo build --manifest-path "$crate/Cargo.toml" --target-dir "$crate/target" \
    --target wasm32-unknown-unknown --release --locked
done
cp reference/target/wasm32-unknown-unknown/release/deepfamily_pq_relation_reference.wasm wasm/reference.wasm
cp p3-smoke/target/wasm32-unknown-unknown/release/deepfamily_pq_p3_smoke.wasm wasm/p3-smoke.wasm
