import http from 'node:http';
import {createReadStream,statSync} from 'node:fs';
import {resolve,dirname,extname,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
const base=dirname(fileURLToPath(import.meta.url));
const mime={'.html':'text/html','.mjs':'text/javascript','.js':'text/javascript','.json':'application/json'};
http.createServer((req,res)=>{
  try {
    const path=resolve(base,'.'+decodeURIComponent(new URL(req.url,'http://127.0.0.1').pathname==='/'
      ? '/index.html':new URL(req.url,'http://127.0.0.1').pathname));
    if(!path.startsWith(base+sep)||!statSync(path).isFile()) throw new Error('not found');
    res.writeHead(200,{'Content-Type':mime[extname(path)]??'application/octet-stream','Cache-Control':'no-store'});
    createReadStream(path).pipe(res);
  }catch {res.writeHead(404).end('Not found');}
}).listen(8765,'127.0.0.1',()=>console.log('http://127.0.0.1:8765'));
