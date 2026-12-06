import fs from 'node:fs';import path from 'node:path';import {fileURLToPath}from'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),src=process.env.DATA_DIR?path.resolve(process.env.DATA_DIR):path.join(root,'data'),dest=path.join(root,'backups',new Date().toISOString().replace(/[:.]/g,'-'));
if(!fs.existsSync(src)){console.log('Папка data пока не создана — резервировать нечего.');process.exit(0)}
fs.mkdirSync(dest,{recursive:true});for(const f of fs.readdirSync(src)){const from=path.join(src,f);if(fs.statSync(from).isFile())fs.copyFileSync(from,path.join(dest,f))}console.log('Резервная копия:',dest);
