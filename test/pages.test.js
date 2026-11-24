import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const read=f=>fs.readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
test('public pages exist with nav, footer text and honest limits',()=>{
 for(const f of ['index.html','about.html','login.html']){const h=read(f);assert.ok(h.includes('href="/login"'),f);assert.ok(h.includes('href="/about"'),f);assert.ok(h.includes('@2026 NexusLife, All Right Reserved'),f);assert.ok(!/<script(?![^>]*\ssrc=)/.test(h),'no inline script '+f);}
 const home=read('index.html');assert.ok(/does not grant|only creates|account only|Signing up creates an account only|does not connect Gmail|Gmail is a separate/i.test(home+read('login.html')));assert.ok(home.includes('Sending is off'));
 assert.ok(!/@gmail\.com/.test(home+read('about.html')),'no personal email published');
 assert.ok(read('workspace.html').includes('src="/app.js"'));
});
test('server maps clean page paths',()=>{const s=fs.readFileSync(new URL('../src/server.js',import.meta.url),'utf8');for(const p of ["'/workspace'","'/login'","'/signup'","'/about'"])assert.ok(s.includes(p));});
