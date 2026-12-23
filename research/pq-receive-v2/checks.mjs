import { ml_kem1024 as kem } from '@noble/post-quantum/ml-kem.js';

const algorithm = 'ML-KEM-1024';
const hex = (str) => Uint8Array.from(str.match(/../g), (x) => Number.parseInt(x, 16));
function same(a,b,label) {
  if (a.length !== b.length || !a.every((v,i)=>v===b[i])) throw new Error(label);
}
const bytes = (x)=>new Uint8Array(x);
const rng = (size)=>crypto.getRandomValues(new Uint8Array(size));
const s = crypto.subtle;
export async function vectors(keygen, encdec) {
  let keys=0, encapsulations=0, decapsulations=0;
  for (const g of keygen.testGroups.filter(g=>g.parameterSet===algorithm)) {
    for (const t of g.tests) {
      const k=kem.keygen(hex(t.d+t.z));
      same(k.publicKey,hex(t.ek),'public key vector');
      same(k.secretKey,hex(t.dk),'secret key vector');
      k.secretKey.fill(0);keys++;
    }
  }
  for (const g of encdec.testGroups.filter(g=>g.parameterSet===algorithm)) {
    if(g.function==='encapsulation') for(const t of g.tests){
      const r=kem.encapsulate(hex(t.ek),hex(t.m));
      same(r.cipherText,hex(t.c),'encapsulation ciphertext vector');
      same(r.sharedSecret,hex(t.k),'encapsulation secret vector');
      r.sharedSecret.fill(0);encapsulations++;
    }
    if(g.function==='decapsulation') for(const t of g.tests){
      const key=hex(t.dk), shared=kem.decapsulate(hex(t.c),key);
      same(shared,hex(t.k),'decapsulation vector');
      shared.fill(0);key.fill(0);decapsulations++;
    }
  }
  if(keys!==25 || encapsulations!==25 || decapsulations!==10) throw new Error('unexpected sample counts');
  return {keys,encapsulations,decapsulations};
}
export async function interop(iterations=50) {
  if(typeof s.encapsulateBits!=='function' || typeof s.decapsulateBits!=='function') return {available:false,reason:'WebCrypto KEM API unavailable'};
  let pair;
  try { pair=await s.generateKey(algorithm,true,['encapsulateBits','decapsulateBits']); }
  catch(e) { if(e.name==='NotSupportedError') return {available:false,reason:e.name}; throw e; }
  const raw=bytes(await s.exportKey('raw-public',pair.publicKey));
  const seed=bytes(await s.exportKey('raw-seed',pair.privateKey));
  const js=kem.keygen(seed);
  same(raw,js.publicKey,'native and JS key generation mismatch');
  const recovered=await s.importKey('raw-seed',seed,algorithm,false,['decapsulateBits']);
  for(let i=0;i<iterations;i++){
    const native=await s.encapsulateBits(algorithm,pair.publicKey);
    same(kem.decapsulate(bytes(native.ciphertext),js.secretKey),bytes(native.sharedKey),'native to JS');
    const fromJS=kem.encapsulate(js.publicKey);
    same(bytes(await s.decapsulateBits(algorithm,recovered,fromJS.cipherText)),fromJS.sharedSecret,'JS to native');
    fromJS.sharedSecret.fill(0);
  }
  seed.fill(0);js.secretKey.fill(0);
  return {available:true,keyRecovery:true,nativeToJS:iterations,jsToNative:iterations};
}
// Pure KEM CPU test: no app envelope, network, or actual identity data.
export async function scan(count=10000) {
  const seed=rng(64), own=kem.keygen(seed), foreign=kem.keygen(rng(64));
  const restored=kem.keygen(seed);
  same(restored.publicKey,own.publicKey,'restored key');
  const records=[];
  for(let i=0;i<count;i++) {
    const enc=kem.encapsulate(i%100===0?own.publicKey:foreign.publicKey);
    records.push({cipher:enc.cipherText,expected:enc.sharedSecret});
  }
  const samples=[];
  for(let run=0;run<3;run++){
    let matched=0;const start=performance.now();
    for(let i=0;i<count;i++) {
      const shared=kem.decapsulate(records[i].cipher,restored.secretKey);
      const equal=shared.every((v,j)=>v===records[i].expected[j]);
      if(equal!==(i%100===0)) throw new Error('unexpected match');
      matched+=Number(equal); shared.fill(0);
    }
    samples.push({elapsedMs:Math.round(performance.now()-start),matched});
  }
  seed.fill(0);own.secretKey.fill(0);foreign.secretKey.fill(0);restored.secretKey.fill(0);
  records.forEach(r=>r.expected.fill(0));
  return {count,publicKeyBytes:own.publicKey.length,kemCiphertextBytes:records[0].cipher.length,samples};
}

export async function nativeScan(count=10000) {
  if(typeof s.encapsulateBits!=='function'||typeof s.decapsulateBits!=='function') return {available:false};
  let own;
  try { own=await s.generateKey(algorithm,true,['encapsulateBits','decapsulateBits']); }
  catch(e) { if(e.name==='NotSupportedError') return {available:false};throw e; }
  const foreign=await s.generateKey(algorithm,false,['encapsulateBits','decapsulateBits']);
  const seed=bytes(await s.exportKey('raw-seed',own.privateKey));
  const restored=await s.importKey('raw-seed',seed,algorithm,false,['decapsulateBits']);
  seed.fill(0);
  const records=[];
  for(let i=0;i<count;i++){
    const enc=await s.encapsulateBits(algorithm,i%100===0?own.publicKey:foreign.publicKey);
    records.push({cipher:enc.ciphertext,expected:bytes(enc.sharedKey)});
  }
  const samples=[];
  for(let run=0;run<3;run++){
    let matched=0;const start=performance.now();
    for(let i=0;i<count;i++){
      const got=bytes(await s.decapsulateBits(algorithm,restored,records[i].cipher));
      const equal=got.every((v,j)=>v===records[i].expected[j]);
      if(equal!==(i%100===0)) throw new Error('unexpected native match');
      matched+=Number(equal);got.fill(0);
    }
    samples.push({elapsedMs:Math.round(performance.now()-start),matched});
  }
  records.forEach(r=>r.expected.fill(0));
  return {available:true,count,samples};
}
