import test from 'node:test';import assert from 'node:assert/strict';import {safeEqual,escapeHtml,makeId} from '../src/lib/security.js';
import {JsonStore} from '../src/lib/storage.js';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
test('safeEqual compares equal and different strings',()=>{assert.equal(safeEqual('abc','abc'),true);assert.equal(safeEqual('abc','abd'),false);assert.equal(safeEqual('a','long'),false)});
test('escapeHtml encodes markup',()=>{assert.equal(escapeHtml('<script>"x"</script>'), '&lt;script&gt;&quot;x&quot;&lt;/script&gt;')});
test('makeId returns unique URL-safe ids',()=>{const a=makeId(),b=makeId();assert.match(a,/^[a-f0-9]{24}$/);assert.notEqual(a,b)});
test('JsonStore persists data atomically',()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'dofeta-'));const s=new JsonStore(d,{items:[]});s.get('items').push({id:1});s.save('items');const t=new JsonStore(d,{items:[]});assert.deepEqual(t.get('items'),[{id:1}]);fs.rmSync(d,{recursive:true,force:true})});
