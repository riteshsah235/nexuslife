import test from 'node:test';import assert from 'node:assert/strict';
import '../public/preview.js';
const p=globalThis.plainPreview;
test('derived previews decode entities without HTML rendering and strip raw URLs',()=>{
 assert.equal(p('Anthropic&#39;s &amp; Google &ldquo;news&rdquo;'),'Anthropic\'s & Google "news"');
 assert.equal(p('------- [Instagram](https://example.invalid/path) View image: https://example.invalid/image'), 'Instagram View image: [link omitted]');
 assert.ok(!p('![tracker](https://example.invalid/pixel)').includes('https'));
});
test('derived preview keeps scripts as harmless plain text and invalid entities bounded',()=>{
 const s=p('&lt;script&gt;alert(1)&lt;/script&gt; &lt;img src=x onerror=evil&gt;');assert.equal(s,'alert(1)');assert.ok(!s.includes('<'));
 assert.equal(p('&#x110000;'),'');assert.ok(p('x'.repeat(40000)).length<=20000);
});

import fs from 'node:fs';
test('preview helper loads before the application',()=>{const html=fs.readFileSync(new URL('../public/workspace.html',import.meta.url),'utf8');assert.ok(html.indexOf('src="/preview.js"')>=0);assert.ok(html.indexOf('src="/preview.js"')<html.indexOf('src="/app.js"'));});

test('mail formatting controls do not fill previews',()=>{assert.equal(p('hello \u200c \u034f world'),'hello world');});
