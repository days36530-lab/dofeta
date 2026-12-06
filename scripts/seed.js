import fs from 'node:fs';import path from 'node:path';import {fileURLToPath}from'node:url';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),dir=path.join(root,'data');fs.mkdirSync(dir,{recursive:true});
const samples={projects:[{id:'demo-landing',name:'Лендинг студии',desc:'Демонстрационный проект HTML/CSS/JS',price:0,html:'<h1>Добро пожаловать</h1>',css:'body{font-family:sans-serif;padding:3rem}',js:'',files:[],by:'DofETA Demo',owner:'demo-seed',at:Date.now()}],products:[],reports:[],bans:[],users:{}};
for(const [k,v]of Object.entries(samples)){const f=path.join(dir,k+'.json');if(!fs.existsSync(f))fs.writeFileSync(f,JSON.stringify(v,null,2))}console.log('Демо-данные добавлены только в отсутствующие коллекции.');
