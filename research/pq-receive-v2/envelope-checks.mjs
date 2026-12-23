import { ml_kem1024 } from '@noble/post-quantum/ml-kem.js';
import { ml_kem1024_p384 } from '@noble/post-quantum/hybrid.js';
import { draftKemSeed } from './draft-derive.mjs';
import { publicFromRoot, deriveViewSeed, sealForResearch, openForResearch, suite } from './envelope.mjs';

const h = (x) => Uint8Array.from(x.match(/../g), (n) => Number.parseInt(n, 16));
const rng = (n) => crypto.getRandomValues(new Uint8Array(n));
const same = (a,b) => a != null && b != null && a.length === b.length && a.every((v,i) => v===b[i]);
const check = (ok,label) => {if (!ok) throw new Error(label);};
const vector = (all, id) => all.find(v=>v.mode===0 && v.kem_id===id && v.kdf_id===2 && v.aead_id===2);
export async function hpkeVectors(all) {
  const v = vector(all,66), hybrid = vector(all,81);
  check(v && hybrid,'missing candidate vectors');
  const hpke = suite();
  const fixtureSeed=draftKemSeed(h(v.ikmR));
  check(same(fixtureSeed,h(v.skRm)),'draft-derived pure seed mismatch');
  const keys=ml_kem1024.keygen(fixtureSeed);
  check(same(keys.publicKey,h(v.pkRm)),'pure key from seed mismatch');
  keys.secretKey.fill(0);
  // Identify the upstream library's DeriveKeyPair behavior explicitly; use
  // the already serialized draft seed for the HPKE wire/schedule tests.
  const pair=await hpke.kem.deriveKeyPair(h(v.ikmR));
  const upstreamDeriveKeyPairMatches=same(new Uint8Array(await hpke.kem.serializePublicKey(pair.publicKey)),h(v.pkRm))
    && same(new Uint8Array(await hpke.kem.serializePrivateKey(pair.privateKey)),fixtureSeed);
  const pk=await hpke.kem.deserializePublicKey(h(v.pkRm)), sk=await hpke.kem.deserializePrivateKey(fixtureSeed);
  // Deterministic randomness is used ONLY for the published test vector.
  const sender=await hpke.createSenderContext({recipientPublicKey:pk,info:h(v.info),ekm:h(v.ikmE)});
  check(same(new Uint8Array(sender.enc),h(v.enc)),'pure encapsulation mismatch');
  const recipient=await hpke.createRecipientContext({recipientKey:sk,enc:h(v.enc),info:h(v.info)});
  let encryptions=0, decryptions=0, exports=0;
  for(const e of v.encryptions) {
    check(same(new Uint8Array(await sender.seal(h(e.pt),h(e.aad))),h(e.ct)),'draft seal mismatch');encryptions++;
    check(same(new Uint8Array(await recipient.open(h(e.ct),h(e.aad))),h(e.pt)),'draft open mismatch');decryptions++;
  }
  for(const e of v.exports) {
    check(same(new Uint8Array(await sender.export(h(e.exporter_context),e.L)),h(e.exported_value)),'draft exporter mismatch');
    check(same(new Uint8Array(await recipient.export(h(e.exporter_context),e.L)),h(e.exported_value)),'draft recipient exporter mismatch');
    exports++;
  }
  // Hybrid comparison at KEM layer only: do NOT build a custom HPKE hybrid combiner.
  const hybridSeed=draftKemSeed(h(hybrid.ikmR),0x0051);
  check(same(hybridSeed,h(hybrid.skRm)),'draft-derived hybrid seed mismatch');
  const hkp=ml_kem1024_p384.keygen(hybridSeed);
  hybridSeed.fill(0);
  check(same(hkp.publicKey,h(hybrid.pkRm)),'hybrid key from seed mismatch');
  const enc=ml_kem1024_p384.encapsulate(hkp.publicKey,h(hybrid.ikmE));
  check(same(enc.cipherText,h(hybrid.enc)) && same(enc.sharedSecret,h(hybrid.shared_secret)),'hybrid KEM encap mismatch');
  check(same(ml_kem1024_p384.decapsulate(enc.cipherText,hkp.secretKey),h(hybrid.shared_secret)),'hybrid KEM decap mismatch');
  hkp.secretKey.fill(0);enc.sharedSecret.fill(0);fixtureSeed.fill(0);
  return {pure:{encryptions,decryptions,exportPairs:exports,adapterDraftDerivationMatches:true,upstreamDeriveKeyPairMatches,publicKeyBytes:1568,encBytes:1568},
    hybrid:{adapterDraftDerivationMatches:true,publishedKEMVectorPassed:true,publicKeyBytes:hkp.publicKey.length,encBytes:enc.cipherText.length,fullHPKE:false}};
}
export async function envelopeChecks() {
  const root=rng(32), other=rng(32);
  const restored=root.slice();
  const pub=await publicFromRoot(root), fromBackup=await publicFromRoot(restored);
  check(same(pub,fromBackup),'public restoration');
  const seed=await deriveViewSeed(root); const otherSeed=await deriveViewSeed(other);
  check(!same(seed,otherSeed),'different synthetic roots');
  seed.fill(0);otherSeed.fill(0);
  const context = {chainId:71n,consumer:rng(20),kind:1,slot:0,recordId:rng(32),recordBinding:rng(32)};
  const msg=rng(128), copy=msg.slice();
  const pending=sealForResearch(pub,context,msg);msg.fill(0); // Caller mutation must not alter payload.
  const env=await pending, another=await sealForResearch(pub,context,copy);
  check(!same(env,another),'fresh encapsulation');
  root.fill(0); // Simulate loss of the active root copy; only original synthetic backup remains.
  check(same(await openForResearch(restored,context,env),copy),'plaintext recovery');
  check(await openForResearch(other,context,env)===null,'wrong root');
  let rejected=0;
  const differentScopes=[
    {...context,chainId:72n},{...context,consumer:rng(20)},{...context,kind:2},
    {...context,slot:1},{...context,recordId:rng(32)},{...context,recordBinding:rng(32)}
  ];
  for(const bad of differentScopes) {
    check(await openForResearch(restored,bad,env)===null,'wrong scope accepted');rejected++;
  }
  for(const offset of [0,4,6,11,11+1568,env.length-1]) {
    const tampered=env.slice();tampered[offset]^=1;
    check(await openForResearch(restored,context,tampered)===null,'tamper accepted');rejected++;
  }
  check(await openForResearch(restored,context,env.slice(0,15))===null,'truncated frame');
  const old=env.slice();old[4]=1;
  check(await openForResearch(restored,context,old)===null,'superseded fixture accepted');
  rejected+=2;
  // A valid replay remains decryptable. Replay prevention belongs to the
  // authenticated on-chain operation and unique record identity, not AEAD.
  check(same(await openForResearch(restored,context,env),copy),'historical replay readable');
  const restoredRecords=[];
  const ownPub=await publicFromRoot(restored), foreignPub=await publicFromRoot(other);
  for(let i=0;i<100;i++){
    const scope={...context,recordId:rng(32),recordBinding:rng(32)};
    const payload=rng(128);restoredRecords.push({scope,payload,env:await sealForResearch(i%10===0?ownPub:foreignPub,scope,payload)});
  }
  let matched=0;
  for(let i=0;i<restoredRecords.length;i++){
    const {scope,payload,env}=restoredRecords[i];
    const opened=await openForResearch(restored,scope,env);
    check(i%10===0?same(opened,payload):opened===null,'scan classification');
    matched+=Number(opened!==null);opened?.fill(0);payload.fill(0);
  }
  restored.fill(0);other.fill(0);copy.fill(0);
  return {rootRestore:true,callerMutationSnapshot:true,repeatedEncryptionDifferent:true,
    wrongRootRejected:true,contextAndFrameRejectionTests:rejected,
    syntheticRecords:100,ownedRecovered:matched,foreignRejected:100-matched,
    payloadBytes:128,envelopeBytes:env.length};
}
