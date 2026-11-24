import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';
const root=new URL('../public/',import.meta.url);
test('install manifest stays same origin with bounded icon sizes',()=>{
 const m=JSON.parse(fs.readFileSync(new URL('manifest.webmanifest',root),'utf8'));assert.equal(m.start_url,'/');assert.equal(m.scope,'/');assert.equal(m.display,'standalone');assert.equal(m.icons.length,2);
 for(const i of m.icons){assert.ok(i.src.startsWith('/icon-'));assert.ok(fs.existsSync(new URL(i.src.slice(1),root)));}
});
test('service worker does not cache or intercept private requests',()=>{
 const s=fs.readFileSync(new URL('sw.js',root),'utf8');assert.ok(!s.includes('caches.'));assert.ok(!/addEventListener\(['"]fetch/.test(s));assert.ok(!s.includes('push'));
 const html=fs.readFileSync(new URL('workspace.html',root),'utf8');assert.ok(html.includes('manifest.webmanifest'));assert.ok(html.includes('network-note'));assert.ok(html.includes('install-app'));
});
