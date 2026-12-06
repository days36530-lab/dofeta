import test from 'node:test';import assert from 'node:assert/strict';import {sendJson,readJson} from '../src/lib/http.js';
test('sendJson writes JSON status and content type',()=>{const res={headers:{},writeHead(s,h){this.status=s;this.headers=h},end(v){this.body=v}};sendJson(res,201,{ok:true});assert.equal(res.status,201);assert.match(res.headers['Content-Type'],/application\/json/);assert.deepEqual(JSON.parse(res.body),{ok:true})});
test('readJson parses request stream',async()=>{async function* req(){yield Buffer.from('{"x":');yield Buffer.from('1}')}assert.deepEqual(await readJson(req()),{x:1})});
test('readJson rejects malformed JSON',async()=>{async function* req(){yield Buffer.from('{bad}')}await assert.rejects(()=>readJson(req()),/Некорректный JSON/)});
