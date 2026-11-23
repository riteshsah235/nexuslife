import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {analyzePdf,readPdfSources} from '../src/pdf.js';
const encoded=name=>fs.readFileSync(new URL('./fixtures/'+name+'.pdf',import.meta.url)).toString('base64');
test('bounded local PDF extraction keeps checklist and date-only precision',async()=>{const r=await analyzePdf(encoded('study'));assert.equal(r.quarantined,false);assert.equal(r.deadline,'2026-11-28');assert.ok(r.checklist.length);assert.equal(r.pages,1);});
test('PDF instructions are quarantined rather than turned into work',async()=>{const r=await analyzePdf(encoded('quarantine'));assert.equal(r.quarantined,true);assert.equal(r.checklist,undefined);});
test('PDF parser rejects non-PDF, oversized and malformed inputs',async()=>{await assert.rejects(analyzePdf('not a PDF'));await assert.rejects(analyzePdf(Buffer.alloc(600000).toString('base64')));await assert.rejects(analyzePdf(Buffer.from('%PDF-malformed').toString('base64')));});

test('PDF source text preserves explicit page binding for cross-source briefs',async()=>{const out=await readPdfSources(encoded('study'));assert.equal(out.sources[0].page,1);assert.ok(out.sources[0].text.includes('2026-11-28'));assert.equal(out.sources.length,out.pages);});
