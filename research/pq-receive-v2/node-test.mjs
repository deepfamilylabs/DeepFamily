import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {vectors,interop,scan} from './checks.mjs';
function json(file,expected) {
  const data=readFileSync(file);
  if(createHash('sha256').update(data).digest('hex')!==expected) throw new Error('vector hash mismatch: '+file);
  return JSON.parse(data);
}
const keygen=json('keygen.json','1708c2d54d17a53577cd56694c002ef7a6687baaf05d567a077fee770a56d713');
const encdec=json('encap.json','42d4cf0816c9998fd43259ffd28773944be096a94dff2140346fa3f6de75f055');
console.log(JSON.stringify({runtime:process.version,openssl:process.versions.openssl,vectors:await vectors(keygen,encdec),interop:await interop(),scan:await scan()},null,2));
