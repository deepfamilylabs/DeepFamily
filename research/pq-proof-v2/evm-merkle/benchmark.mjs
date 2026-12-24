import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import solc from 'solc';
import {createEVM} from '@ethereumjs/evm';
import {Common,Mainnet,Hardfork} from '@ethereumjs/common';
import {Interface,getBytes,hexlify} from 'ethers';
import {createAddressFromString} from '@ethereumjs/util';

const source=readFileSync(new URL('./ResearchMerkle512.sol',import.meta.url),'utf8');
const input={language:'Solidity',sources:{'ResearchMerkle512.sol':{content:source}},
  settings:{optimizer:{enabled:true,runs:200},viaIR:true,evmVersion:'cancun',
    outputSelection:{'*':{'*':['abi','evm.deployedBytecode.object']}}}};
const compiled=JSON.parse(solc.compile(JSON.stringify(input)));
const errors=(compiled.errors??[]).filter(x=>x.severity==='error');
if(errors.length)throw Error(errors.map(x=>x.formattedMessage).join('\n'));
const contract=compiled.contracts['ResearchMerkle512.sol'].ResearchMerkle512;
const code=getBytes('0x'+contract.evm.deployedBytecode.object);
const abi=new Interface(contract.abi);
const common=new Common({chain:Mainnet,hardfork:Hardfork.Osaka});
const evm=await createEVM({common});
console.log('Local EthereumJS EVM Osaka, solc',solc.version(),'runtime bytes',code.length);
async function call(name,args,vm=evm,allowFail=false){
  const data=getBytes(abi.encodeFunctionData(name,args));
  const res=await vm.runCode({code,data,gasLimit:100_000_000n,isStatic:true});
  if(res.exceptionError){
    if(allowFail)return {failed:true,error:String(res.exceptionError.error)};
    throw Error(name+': '+res.exceptionError.error);
  }
  const decoded=abi.decodeFunctionResult(name,res.returnValue);
  const zeros=data.filter(b=>b===0).length;
  const nonzeros=data.length-zeros;
  const execution=Number(res.executionGasUsed);
  // EIP-7623 total gas floor and normal base+calldata+execution,
  // not additive with the floor. No access list or transaction broadcast.
  const intrinsic=21000+4*zeros+16*nonzeros;
  const floor=21000+10*(zeros+4*nonzeros);
  return {decoded,execution,calldataBytes:data.length,zeros,
    estimatedEthCharge:Math.max(intrinsic+execution,floor),
    ethereumDataFloor:floor,confluxMinGasLimit:100*data.length};
}
function h(data){return createHash('blake2b512').update(data).digest()}
function digest(hex){const b=Buffer.from(hex);assert.equal(b.length,64);return [hexlify(b.subarray(0,32)),hexlify(b.subarray(32,64))]}
function joined(r){return Buffer.concat([Buffer.from(getBytes(r[0])),Buffer.from(getBytes(r[1]))])}
function leaf(data){return h(Buffer.concat([Buffer.from([0]),data]))}
function parent(left,right){return h(Buffer.concat([Buffer.from([1]),left,right]))}
function u32(i){const b=Buffer.alloc(4);b.writeUInt32LE(i);return b;}
function flip(d,byte){const b=Buffer.from(d);b[byte]^=1;return b;}

const abc=Buffer.from('abc');
const abcExpected='ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923';
assert.equal(h(abc).toString('hex'),abcExpected);
for(const buf of [abc,...[0,1,31,32,63,64,65,127,128,129,255,256,257,511,512,513,1024].map(n=>Buffer.from(Array.from({length:n},(_,i)=>(i*131+17)%256)))]){
  const r=await call('hash512',[hexlify(buf)]);
  assert.deepEqual(joined(r.decoded[0]),h(buf),`hash length ${buf.length}`);
  console.log('hash bytes',buf.length,'execution',r.execution);
}
const lv=Buffer.alloc(37,17), rv=Buffer.alloc(19,33);
const l=leaf(lv), r=leaf(rv);
assert.deepEqual(joined((await call('leafHash',[hexlify(lv)])).decoded[0]),l);
assert.deepEqual(joined((await call('nodeHash',[digest(l),digest(r)])).decoded[0]),parent(l,r));
for (let i=0;i<32;i++){
  const left=h(Buffer.concat([Buffer.from([11]),u32(i)]));
  const right=h(Buffer.concat([Buffer.from([12]),u32(i)]));
  assert.deepEqual(joined((await call('nodeHashFast',[digest(left),digest(right)])).decoded[0]),parent(left,right));
}
console.log('Standard hash + domain-separated leaf/node vectors passed; 32 optimized-node vectors match');
// An empty-account STATICCALL may report success with zero return bytes;
// neither implementation may silently authenticate if the precompile disappears.
const unavailable=await createEVM({common:new Common({chain:Mainnet,hardfork:Hardfork.Osaka}),
  customPrecompiles:[{address:createAddressFromString('0x0000000000000000000000000000000000000009')}]});
assert.equal((await call('hash512',[hexlify(abc)],unavailable,true)).failed,true);
assert.equal((await call('nodeHashFast',[digest(l),digest(r)],unavailable,true)).failed,true);
console.log('Removed-precompile simulation rejected by both hash paths');

// One deterministic pseudo-random query set per depth. Sampling is NOT
// a real STARK challenge; benchmark only; no engineered clustering.
function queries(depth,n=128){
  const out=new Set();
  for(let i=0;out.size<n;++i){
    const b=createHash('sha256').update('DF-PQ-MERKLE-RESEARCH').update(u32(i)).digest();
    out.add(b.readUInt32LE() % 2**depth);
  }
  return [...out].sort((a,b)=>a-b);
}
function sizeByArity(depth,indices,logArity){
  let frontier=new Set(indices);
  let siblings=0,hashes=0,remain=depth;
  while(remain){
    const step=Math.min(remain,logArity), arity=2**step;
    const parents=new Map();
    for(const k of frontier){const p=Math.floor(k/arity);parents.set(p,(parents.get(p)??0)+1);}
    for(const count of parents.values())siblings+=arity-count;
    hashes+=parents.size;
    frontier=new Set(parents.keys());
    remain-=step;
  }
  assert.equal(frontier.size,1);
  return {siblings,hashes,siblingBytes:64*siblings};
}
// Build one full synthetic tree; each level is stored densely as 64-byte digests.
// Depth 17 corresponds to prior narrow LDE, depth 20 to byte-SSA LDE.
// Benchmarks prove one tree at a time, NOT multiple STARK commitments.
const maxDepth=20;
const levels=[];
let first=Buffer.alloc(2**maxDepth*64);
const t0=performance.now();
for(let i=0;i<2**maxDepth;i++){leaf(u32(i)).copy(first,64*i)}
levels.push(first);
for(let hgt=1;hgt<=maxDepth;hgt++){
  const prev=levels[hgt-1],cur=Buffer.alloc(prev.length/2);
  for(let i=0;i<cur.length/64;i++){
    parent(prev.subarray(128*i,128*i+64),prev.subarray(128*i+64,128*i+128)).copy(cur,64*i);
  }
  levels.push(cur);
}
console.log('Synthetic tree generated ms',Math.round(performance.now()-t0));
function get(level,i){return levels[level].subarray(64*i,64*i+64)}
function multiproof(depth,indices,lookup=get){
  const leaves=indices.map(i=>lookup(0,i));
  let front=indices.slice(),siblings=[],hashes=0;
  for(let level=0;level<depth;level++){
    const next=[];
    for(let i=0;i<front.length;){
      const k=front[i++];
      if(k%2===0&&front[i]===k+1)i++;
      else siblings.push(lookup(level,k^1));
      next.push(Math.floor(k/2));hashes++;
    }
    front=next;
  }
  assert.deepEqual(front,[0]);
  return {leaves,siblings,hashes,root:lookup(depth,0)};
}
for(const depth of [17,20]){
  const indices=queries(depth),p=multiproof(depth,indices);
  const args=[digest(p.root),depth,indices,p.leaves.map(digest),p.siblings.map(digest)];
  assert.equal(p.siblings.length,sizeByArity(depth,indices,1).siblings);
  const t=performance.now();
  const v=await call('verifyMulti',args);
  assert.equal(v.decoded[0],true);
  const {decoded,...gas}=v;
  const fastStart=performance.now();
  const fast=await call('verifyMultiFast',args);
  assert.equal(fast.decoded[0],true);
  const {decoded:fastDecoded,...fastGas}=fast;
  console.log(JSON.stringify({depth,queries:128,root:digest(p.root),siblings:p.siblings.length,nodeHashes:p.hashes,
    pathBytes:p.siblings.length*64,leafDigestBytes:p.leaves.length*64,nonDedupPathBytes:depth*128*64,
    baselineAndFastElapsedMs:Math.round(performance.now()-t),...gas,fastElapsedMs:Math.round(performance.now()-fastStart),fast:fastGas,
    arityCounts:[1,2,3].map(k=>({arity:2**k,...sizeByArity(depth,indices,k)}))}));
  if(depth===17){
    // Negative tests keep exactly the same independently known expected
    // root, except in the two explicit corrupted-root tests.
    // Use a smaller query fixture for two root mutations, leaf and sibling,
    // malformed missing/extra paths, duplicate and out-of-range indices.
    const smallIdx=indices.slice(0,4),small=multiproof(depth,smallIdx);
    const sm=[digest(small.root),depth,smallIdx,small.leaves.map(digest),small.siblings.map(digest)];
    const neg=[
      [digest(flip(small.root,0)),...sm.slice(1)],
      [digest(flip(small.root,63)),...sm.slice(1)],
      [...sm.slice(0,3),[digest(flip(small.leaves[0],63)),...sm[3].slice(1)],sm[4]],
      [...sm.slice(0,4),[digest(flip(small.siblings[0],63)),...sm[4].slice(1)]],
      [...sm.slice(0,4),sm[4].slice(1)],
      [...sm.slice(0,4),[...sm[4],sm[4][0]]],
      [sm[0],depth,[smallIdx[0],smallIdx[0],...smallIdx.slice(2)],sm[3],sm[4]],
      [sm[0],depth,[...smallIdx.slice(0,-1),2**depth],sm[3],sm[4]],
      [sm[0],0,smallIdx,sm[3],sm[4]],
    ];
    assert.equal((await call('verifyMulti',sm)).decoded[0],true);
    assert.equal((await call('verifyMultiFast',sm)).decoded[0],true);
    for(const x of neg){
      assert.equal((await call('verifyMulti',x)).decoded[0],false);
      assert.equal((await call('verifyMultiFast',x)).decoded[0],false);
    }
    console.log('9 malformed authentication fixtures rejected by both implementations');
  }
}

// Measure an authentication stage including row hashing and actual row bytes
// at sizes corresponding to the previous narrow/SSA main trace plus salts.
// This is a synthetic tree; nonqueried leaves are unchanged toy leaves and
// the encoding is not the actual P3 committed codeword.
for(const [depth,rowBytes] of [[17,1560],[20,240]]){
  const indices=queries(depth);
  const rows=indices.map(i=>createHash('shake256',{outputLength:rowBytes}).update('DF-PQ-SYNTHETIC-ROW').update(u32(i)).digest());
  const overrides=Array.from({length:depth+1},()=>new Map());
  for(let i=0;i<indices.length;i++)overrides[0].set(indices[i],leaf(rows[i]));
  const lookup=(level,index)=>overrides[level]?.get(index)??get(level,index);
  let frontier=new Set(indices);
  for(let level=0;level<depth;level++){
    let next=new Set([...frontier].map(i=>Math.floor(i/2)));
    for(const k of next)overrides[level+1].set(k,parent(lookup(level,k*2),lookup(level,k*2+1)));
    frontier=next;
  }
  const p=multiproof(depth,indices,lookup);
  const args=[digest(p.root),depth,rowBytes,indices,rows.map(hexlify),p.siblings.map(digest)];
  const t=performance.now();
  const verified=await call('verifyRowsFast',args);
  assert.equal(verified.decoded[0],true);
  const {decoded,...gas}=verified;
  console.log(JSON.stringify({rowAuthentication:true,depth,rowBytes,queries:128,siblingBytes:p.siblings.length*64,rawRowBytes:128*rowBytes,elapsedMs:Math.round(performance.now()-t),...gas}));
  if(depth===17){
    const smallIdx=indices.slice(0,4),q=multiproof(depth,smallIdx,lookup),smallRows=rows.slice(0,4);
    const sm=[digest(q.root),depth,rowBytes,smallIdx,smallRows.map(hexlify),q.siblings.map(digest)];
    assert.equal((await call('verifyRowsFast',sm)).decoded[0],true);
    assert.equal((await call('verifyRowsFast',[...sm.slice(0,4),[hexlify(flip(smallRows[0],0)),...sm[4].slice(1)],sm[5]])).decoded[0],false);
    assert.equal((await call('verifyRowsFast',[sm[0],depth,rowBytes-1,...sm.slice(3)])).decoded[0],false);
    console.log('Mutated row and wrong row width rejected');
  }
}
