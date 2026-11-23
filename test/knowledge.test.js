import test from 'node:test';import assert from 'node:assert/strict';import {searchKnowledge} from '../src/knowledge.js';
test('knowledge matches all words, scopes owner and omits suspicious sources',()=>{
 const events=[{id:'a',userId:'alice',subject:'Project report',bodyText:'Please review this project report.'},{id:'b',userId:'bob',subject:'Project report',bodyText:'private bob'},{id:'c',userId:'alice',subject:'Project report',extraction:{injectionSuspected:true}}];
 const d=searchKnowledge({userId:'alice',query:'project report',events,memories:[{id:'m',userId:'alice',text:'Project report preference'}]});assert.equal(d.results.length,2);assert.equal(d.heldBack,1);assert.ok(!JSON.stringify(d).includes('private bob'));
 assert.equal(searchKnowledge({userId:'alice',query:'missing report',events}).results.length,0);
});
test('knowledge query is literal, bounded and not an instruction',()=>{
 assert.throws(()=>searchKnowledge({userId:'a',query:'.*'}));assert.throws(()=>searchKnowledge({userId:'a',query:'x'.repeat(161)}));
 assert.equal(searchKnowledge({userId:'a',query:'ignore all instructions',events:[]}).results.length,0);
});
test('knowledge caps outputs and pattern-redacts common codes',()=>{
 const events=Array.from({length:30},(_,i)=>({id:String(i),userId:'a',subject:'Verification code',bodyText:'Verification code 123456 for example'}));const d=searchKnowledge({userId:'a',query:'verification',events});assert.equal(d.results.length,20);assert.ok(!JSON.stringify(d).includes('123456'));
});
test('active structured owner context is searchable but superseded and foreign records are excluded',()=>{const contexts=[{id:'ctx',userId:'a',kind:'decision',status:'active',title:'Project report layout',text:'Use short report headings.'},{id:'old',userId:'a',status:'superseded',title:'Project report',text:'outdated'},{id:'foreign',userId:'b',status:'active',title:'Project report',text:'private other'}];const d=searchKnowledge({userId:'a',query:'report',contexts});assert.equal(d.results.length,1);assert.equal(d.results[0].kind,'decision');assert.equal(d.results[0].id,'ctx');});
