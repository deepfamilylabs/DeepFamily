import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { hpkeVectors, envelopeChecks } from './envelope-checks.mjs';
const data=readFileSync('hpke-vectors.json');
if(createHash('sha256').update(data).digest('hex')!=='35c59f4a0132e5631e50ac039d8ca3a72e99f5e92dfd94d45338d6ae243f613c') throw Error('HPKE sample hash mismatch');
console.log(JSON.stringify({runtime:process.version,vectors:await hpkeVectors(JSON.parse(data)),envelope:await envelopeChecks()},null,2));
