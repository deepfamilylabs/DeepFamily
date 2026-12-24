// SPDX-License-Identifier: MIT
pragma solidity ^0.8.30;

/// Research-only RFC 7693 BLAKE2b-512 wrapper and strict binary Merkle
/// multiproof authentication. Not a STARK verifier or production contract.
/// Full 64-byte digests are compared; leaf and node domains differ.
/// Uses EIP-152 and rejects missing/incorrect-sized precompile results.
contract ResearchMerkle512 {
    struct Digest { bytes32 a; bytes32 b; }

    function hash512(bytes memory data) public view returns (Digest memory result) {
        bytes32 a;
        bytes32 b;
        assembly ("memory-safe") {
            let len := mload(data)
            // 213 bytes required by EIP-152, allocate larger aligned scratch
            // for safe word writes. This is a standard unkeyed 64-byte digest.
            let p := mload(0x40)
            mstore(0x40, add(p, 256))
            // Initial state from RFC 7693, h[0] XOR 0x01010040, little endian.
            mstore(p, shl(224, 12))
            mstore(add(p, 4), 0x48c9bdf267e6096a3ba7ca8485ae67bb2bf894fe72f36e3cf1361d5f3af54fa5)
            mstore(add(p, 36), 0xd182e6ad7f520e511f6c3e2b8c68059b6bbd41fbabd9831f79217e1319cde05b)
            // Counter must fit t0; memory-sized messages cannot exceed 2^64-1.
            if gt(len, 0xffffffffffffffff) { revert(0,0) }
            let off := 0
            for { } 1 { } {
                let remaining := sub(len, off)
                let take := remaining
                if gt(take, 128) { take := 128 }
                // Copy exactly take bytes into a freshly zero-padded block.
                for { let j := 0 } lt(j, 128) { j := add(j, 32) } {
                    let word := 0
                    if lt(j, take) {
                        word := mload(add(add(add(data, 32), off), j))
                        let rest := sub(take, j)
                        if lt(rest, 32) {
                            let shift := mul(sub(32, rest), 8)
                            word := shl(shift, shr(shift, word))
                        }
                    }
                    mstore(add(add(p, 68), j), word)
                }
                let total := add(off, take)
                let finalBlock := eq(total, len)
                // t0 and t1 are little-endian. t1 is zero.
                mstore(add(p, 196), 0)
                for { let j := 0 } lt(j, 8) { j := add(j, 1) } {
                    mstore8(add(add(p, 196), j), and(shr(mul(8, j), total), 255))
                }
                mstore8(add(p, 212), finalBlock)
                // Output state overwrites previous state after the call.
                if iszero(staticcall(gas(), 9, p, 213, add(p, 4), 64)) { revert(0,0) }
                if iszero(eq(returndatasize(), 64)) { revert(0,0) }
                if finalBlock { break }
                off := total
            }
            a := mload(add(p, 4))
            b := mload(add(p, 36))
        }
        result = Digest(a,b);
    }

    function leafHash(bytes memory data) public view returns (Digest memory) {
        return hash512(abi.encodePacked(bytes1(0x00), data));
    }

    function nodeHash(Digest memory left, Digest memory right) public view returns (Digest memory) {
        return hash512(abi.encodePacked(bytes1(0x01), left.a, left.b, right.a, right.b));
    }

    /// Authenticate supplied leaf DIGESTS to an independently fixed root.
    /// The ordered query indices must be determined by a complete STARK
    /// transcript in any eventual integration, not chosen by the proof.
    /// This stage alone does not bind leaf digests to polynomial row values.
    function verifyMulti(
        Digest calldata expectedRoot,
        uint32 depth,
        uint32[] calldata orderedIndices,
        Digest[] calldata leafDigests,
        Digest[] calldata siblings
    ) external view returns (bool) {
        uint256 n = orderedIndices.length;
        if (depth == 0 || depth > 30 || n == 0 || n > 128 || leafDigests.length != n) return false;
        uint256 limit = uint256(1) << depth;
        uint32[] memory idx = new uint32[](n);
        Digest[] memory work = new Digest[](n);
        for (uint256 i; i < n; ++i) {
            uint32 k = orderedIndices[i];
            if (k >= limit || (i != 0 && orderedIndices[i-1] >= k)) return false;
            idx[i] = k;
            work[i] = leafDigests[i];
        }
        uint256 pos;
        for (uint32 level; level < depth; ++level) {
            uint256 nextN;
            uint256 i;
            while (i < n) {
                uint32 k = idx[i];
                Digest memory left;
                Digest memory right;
                if ((k & 1) == 0 && i + 1 < n && idx[i+1] == k+1) {
                    // Both siblings are in the authenticated frontier; no
                    // sibling disclosure is necessary.
                    left = work[i]; right = work[i+1]; i += 2;
                } else {
                    if (pos >= siblings.length) return false;
                    Digest memory sibling = siblings[pos++];
                    if ((k & 1) == 0) { left = work[i]; right = sibling; }
                    else { left = sibling; right = work[i]; }
                    ++i;
                }
                idx[nextN] = k >> 1;
                work[nextN] = nodeHash(left, right);
                ++nextN;
            }
            n = nextN;
        }
        return n == 1 && idx[0] == 0 && pos == siblings.length
            && work[0].a == expectedRoot.a && work[0].b == expectedRoot.b;
    }

    /// Same tagged 129-byte message as nodeHash. Reuse a 256-byte scratch
    /// area supplied by the caller. The two BLAKE2b blocks are packed
    /// directly, avoiding per-node ABI byte-array allocation.
    function _hashNodeAt(bytes32 la, bytes32 lb, bytes32 ra, bytes32 rb, uint256 p)
        internal view returns (bytes32 a, bytes32 b)
    {
        assembly ("memory-safe") {
            mstore(p, shl(224, 12))
            mstore(add(p, 4), 0x48c9bdf267e6096a3ba7ca8485ae67bb2bf894fe72f36e3cf1361d5f3af54fa5)
            mstore(add(p, 36), 0xd182e6ad7f520e511f6c3e2b8c68059b6bbd41fbabd9831f79217e1319cde05b)
            // 0x01 || la || lb || ra || first 31 bytes of rb (128 bytes).
            mstore(add(p, 68), or(shl(248, 1), shr(8, la)))
            mstore(add(p, 100), or(shl(248, and(la, 255)), shr(8, lb)))
            mstore(add(p, 132), or(shl(248, and(lb, 255)), shr(8, ra)))
            mstore(add(p, 164), or(shl(248, and(ra, 255)), shr(8, rb)))
            mstore(add(p, 196), 0)
            mstore8(add(p, 196), 128)
            if iszero(staticcall(gas(), 9, p, 213, add(p, 4), 64)) { revert(0,0) }
            if iszero(eq(returndatasize(), 64)) { revert(0,0) }
            // Final block: last byte of rb, followed by 127 zeros.
            mstore(add(p, 68), shl(248, and(rb, 255)))
            mstore(add(p, 100), 0)
            mstore(add(p, 132), 0)
            mstore(add(p, 164), 0)
            mstore(add(p, 196), 0)
            mstore8(add(p, 196), 129)
            mstore8(add(p, 212), 1)
            if iszero(staticcall(gas(), 9, p, 213, add(p, 4), 64)) { revert(0,0) }
            if iszero(eq(returndatasize(), 64)) { revert(0,0) }
            a:=mload(add(p,4))
            b:=mload(add(p,36))
        }
    }

    function nodeHashFast(Digest calldata left, Digest calldata right)
        external view returns (Digest memory result)
    {
        uint256 p;
        assembly ("memory-safe") {
            p:=mload(0x40)
            mstore(0x40,add(p,256))
        }
        (bytes32 a,bytes32 b)=_hashNodeAt(left.a,left.b,right.a,right.b,p);
        result=Digest(a,b);
    }

    /// Identical witness encoding/checks to verifyMulti, with fixed scratch
    /// memory reused across every hash and split digest arrays updated in place.
    function verifyMultiFast(
        Digest calldata expectedRoot,uint32 depth,uint32[] calldata orderedIndices,
        Digest[] calldata leafDigests,Digest[] calldata siblings
    ) external view returns (bool) {
        uint256 n=orderedIndices.length;
        if(depth==0||depth>30||n==0||n>128||leafDigests.length!=n)return false;
        uint256 limit=uint256(1)<<depth;
        uint32[] memory idx=new uint32[](n);
        bytes32[] memory partA=new bytes32[](n);
        bytes32[] memory partB=new bytes32[](n);
        for(uint256 i;i<n;++i){
            uint32 k=orderedIndices[i];
            if(k>=limit||(i!=0&&orderedIndices[i-1]>=k))return false;
            idx[i]=k;partA[i]=leafDigests[i].a;partB[i]=leafDigests[i].b;
        }
        return _verifyFrontier(expectedRoot,depth,idx,partA,partB,siblings);
    }

    /// Research row-authentication variant. rowBytes is a fixture/configuration
    /// value; a real STARK verifier must fix the exact row width and encoding.
    function verifyRowsFast(
        Digest calldata expectedRoot,uint32 depth,uint32 rowBytes,uint32[] calldata orderedIndices,
        bytes[] calldata rowData,Digest[] calldata siblings
    ) external view returns (bool) {
        uint256 n=orderedIndices.length;
        if(depth==0||depth>30||n==0||n>128||rowData.length!=n||rowBytes==0||rowBytes>4096)return false;
        uint256 limit=uint256(1)<<depth;
        uint32[] memory idx=new uint32[](n);
        bytes32[] memory partA=new bytes32[](n);
        bytes32[] memory partB=new bytes32[](n);
        for(uint256 i;i<n;++i){
            uint32 k=orderedIndices[i];
            if(k>=limit||(i!=0&&orderedIndices[i-1]>=k)||rowData[i].length!=rowBytes)return false;
            Digest memory leaf=leafHash(rowData[i]);
            idx[i]=k;partA[i]=leaf.a;partB[i]=leaf.b;
        }
        return _verifyFrontier(expectedRoot,depth,idx,partA,partB,siblings);
    }

    function _verifyFrontier(
        Digest calldata expectedRoot,uint32 depth,uint32[] memory idx,
        bytes32[] memory partA,bytes32[] memory partB,Digest[] calldata siblings
    ) private view returns (bool) {
        uint256 n=idx.length;
        uint256 p;
        assembly ("memory-safe") {p:=mload(0x40) mstore(0x40,add(p,256))}
        uint256 pos;
        for(uint32 level;level<depth;++level){
            uint256 nextN;uint256 i;
            while(i<n){
                uint32 k=idx[i];
                bytes32 la;bytes32 lb;bytes32 ra;bytes32 rb;
                if((k&1)==0&&i+1<n&&idx[i+1]==k+1){
                    la=partA[i];lb=partB[i];ra=partA[i+1];rb=partB[i+1];i+=2;
                }else{
                    if(pos>=siblings.length)return false;
                    if((k&1)==0){
                        la=partA[i];lb=partB[i];ra=siblings[pos].a;rb=siblings[pos].b;
                    }else{
                        la=siblings[pos].a;lb=siblings[pos].b;ra=partA[i];rb=partB[i];
                    }
                    ++pos;++i;
                }
                idx[nextN]=k>>1;
                (partA[nextN],partB[nextN])=_hashNodeAt(la,lb,ra,rb,p);
                ++nextN;
            }
            n=nextN;
        }
        return n==1&&idx[0]==0&&pos==siblings.length&&partA[0]==expectedRoot.a&&partB[0]==expectedRoot.b;
    }
}
