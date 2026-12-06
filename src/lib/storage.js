import fs from 'node:fs';
import path from 'node:path';
export class JsonStore {
  constructor(dir, defaults={}) { this.dir=dir; this.data={}; this.defaults=defaults; fs.mkdirSync(dir,{recursive:true}); for(const [k,v] of Object.entries(defaults)){const f=path.join(dir,k+'.json');try{this.data[k]=JSON.parse(fs.readFileSync(f,'utf8'));}catch{this.data[k]=structuredClone(v);}} }
  get(name){return this.data[name];}
  save(name){const f=path.join(this.dir,name+'.json'), tmp=f+'.tmp';fs.writeFileSync(tmp,JSON.stringify(this.data[name],null,2));fs.renameSync(tmp,f);}
}
