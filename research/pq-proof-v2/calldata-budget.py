#!/usr/bin/env python3
"""Screen raw synthetic proof bytes against published chain transaction limits.

No transaction is constructed or broadcast. This is not verifier gas estimation.
ABI framing and public inputs are excluded: they add bytes to the transaction.
"""
import argparse
import gzip
import json
from pathlib import Path

def screen(raw: bytes, ethereum_cap: int, conflux_cap: int) -> dict:
    size = len(raw)
    zeros = raw.count(0)
    nonzeros = size - zeros
    # EIP-7623: TOTAL_COST_FLOOR_PER_TOKEN=10, nonzero byte=4 tokens.
    eth_floor = 21_000 + 10 * (zeros + 4 * nonzeros)
    # Conflux eSpace / CIP-130 documents a minimum *gas limit*, not gas used.
    cfx_limit = 100 * size
    return {
        "proofBytes": size,
        "zeroBytes": zeros,
        "gzipBytes": len(gzip.compress(raw, compresslevel=9, mtime=0)),
        "ethereumDataFloorGas": eth_floor,
        "ethereumCap": ethereum_cap,
        "ethereumRawImpossible": eth_floor > ethereum_cap,
        "confluxMinimumGasLimit": cfx_limit,
        "confluxCap": conflux_cap,
        "confluxRawImpossible": cfx_limit > conflux_cap,
    }

def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("proofs", type=Path, nargs="+")
    parser.add_argument("--ethereum-cap", type=int, default=16_777_216)
    parser.add_argument("--conflux-cap", type=int, default=30_000_000)
    args = parser.parse_args()
    # Sanity-check arithmetic on a known mixed byte sequence.
    assert screen(b"\0\1", 21_049, 199)["ethereumDataFloorGas"] == 21_050
    assert screen(b"\0\1", 21_049, 199)["confluxMinimumGasLimit"] == 200
    print(json.dumps({
        str(p): screen(p.read_bytes(), args.ethereum_cap, args.conflux_cap)
        for p in args.proofs
    }, indent=2))

if __name__ == "__main__":
    main()
