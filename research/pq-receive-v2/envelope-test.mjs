import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { draftKemSeed } from './draft-derive.mjs';
import { hpkeVectors, envelopeChecks } from './envelope-checks.mjs';
const data=readFileSync('hpke-vectors.json');
if(createHash('sha256').update(data).digest('hex')!=='35c59f4a0132e5631e50ac039d8ca3a72e99f5e92dfd94d45338d6ae243f613c') throw Error('HPKE sample hash mismatch');
const vectors=JSON.parse(data);
let independent=0;
for (const v of vectors.filter(v=>v.kem_id===66 || v.kem_id===81)) {
  const L=v.kem_id===66?64:32, label=Buffer.from('DeriveKeyPair');
  const framed=Buffer.concat([Buffer.from(v.ikmR,'hex'),Buffer.from('HPKE-v1KEM'),
    Buffer.from([0,v.kem_id]),Buffer.from([0,label.length]),label,Buffer.from([0,L])]);
  const independentSeed=createHash('shake256',{outputLength:L}).update(framed).digest();
  const got=Buffer.from(draftKemSeed(Buffer.from(v.ikmR,'hex'),v.kem_id));
  if(!got.equals(independentSeed)||!got.equals(Buffer.from(v.skRm,'hex')))throw Error('independent derivation mismatch');
  independent++;
}
console.log(JSON.stringify({runtime:process.version,independentDraftDerivationVectors:independent,vectors:await hpkeVectors(vectors),envelope:await envelopeChecks()},null,2));
