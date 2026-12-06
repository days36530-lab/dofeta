/* Общий классический скрипт (работает и по http, и при открытии файла напрямую). */
(()=>{const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const uid=()=>{try{let i=localStorage.getItem('uid');if(!i){i=crypto.randomUUID?crypto.randomUUID():String(Date.now())+Math.random();localStorage.setItem('uid',i)}return i}catch(e){return'local'}};
const api=async(u,o={})=>{const h={...(o.headers||{}),'X-User-Id':uid()};if(o.body&&!h['Content-Type'])h['Content-Type']='application/json';let r;try{r=await fetch(u,{...o,headers:h})}catch(e){throw new Error('Сервер не запущен. Выполните npm start и откройте адрес из терминала.')}const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'HTTP '+r.status);return j};
const ls={get(k,d){try{const v=localStorage.getItem(k);return v===null?d:v}catch(e){return d}},set(k,v){try{localStorage.setItem(k,v);return true}catch(e){return false}},del(k){try{localStorage.removeItem(k)}catch(e){}},json(k){try{return JSON.parse(localStorage.getItem(k)||'[]')}catch(e){return[]}}};
const theme={get:()=>ls.get('theme','auto'),set(v){v==='auto'?ls.del('theme'):ls.set('theme',v);v==='auto'?document.documentElement.removeAttribute('data-theme'):document.documentElement.setAttribute('data-theme',v)}};
window.DofUI={esc,api,ls,theme,money:n=>'$'+Number(n||0).toFixed(2)}})();
