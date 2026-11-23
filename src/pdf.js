import{localComputeAdmission}from'./computeAdmission.js';
import{spawn}from'node:child_process';
import{pdfProcessOptions}from'./pdfIsolation.js';
import {heuristicExtract} from './reader.js';
import {redactForInference} from './llm/provider.js';
let active=false;
export async function analyzePdf(base64) {
 if(active)throw Error('A PDF is already being processed. Try again shortly');
 const parsed=await readPdfSources(base64);
 return analyzeParsedPdf(parsed);
}
export async function readPdfSources(base64) {
 if(active)throw Error('A PDF is already being processed. Try again shortly');
 const release=localComputeAdmission.acquire('pdf');active=true;try{return await readPdfIsolated(base64);}finally{active=false;release();}
}
async function readPdfIsolated(base64) {
 if(typeof base64!=='string' || base64.length>684000 || !/^[A-Za-z0-9+/=]+$/.test(base64))throw Error('Choose a PDF under 500 KB');
 const data=Buffer.from(base64,'base64');
 if(data.length>512000 || !data.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Choose a PDF under 500 KB');
 const parsed=await new Promise((resolve,reject)=>{
  // No credentials, application data paths or parent process heap are inherited.
  // Node permissions deny child creation, workers and filesystem access outside
  // this parser and its dependencies. This is not a full OS/network sandbox.
  const isolation=pdfProcessOptions();const child=spawn(isolation.executable,isolation.args,isolation.options);
  let output='',bytes=0,done=false,failed=null;
  const finish=(error,result)=>{if(done)return;if(error&&child.exitCode===null&&child.signalCode===null){failed=error;child.kill('SIGKILL');return;}done=true;clearTimeout(timer);error?reject(Error(error)):resolve(result);};
  const timer=setTimeout(()=>finish('PDF processing timed out'),5000);
  child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>200000)return finish('PDF parser exceeded output limit');output+=chunk;});
  // Diagnostics are deliberately discarded, never returned/logged as content.
  child.stderr.on('data',()=>{});
  child.once('error',()=>finish('PDF parser could not process this file'));
  child.once('close',code=>{if(done)return;if(failed)return finish(failed);if(code!==0)return finish('PDF parser stopped before completion');try{const r=JSON.parse(output);if(r.error)return finish('PDF could not be read within text-only limits (500 KB, 10 pages, 12000 characters). Encrypted, scanned or malformed PDFs are not supported.');if(typeof r.text!=='string'||r.text.length>12000||!Number.isInteger(r.pages)||r.pages<1||r.pages>10||!Array.isArray(r.sources)||r.sources.length!==r.pages||r.sources.some(p=>!Number.isInteger(p.page)||p.page<1||p.page>10||typeof p.text!=='string'||p.text.length>12000))throw Error();finish(null,r);}catch{finish('PDF parser returned invalid output');}});
  child.stdin.on('error',()=>{});child.stdin.end(base64);
 });
 return parsed;
}
function analyzeParsedPdf(parsed){
 const extraction=heuristicExtract(parsed.text);
 if(extraction.injectionSuspected)return {quarantined:true,pages:parsed.pages,note:'PDF text was held back because it tried to direct the assistant. No checklist created.'};
 const lines=parsed.text.split(/\n|(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean);
 const asks=lines.filter(s=>/\b(submit|review|complete|prepare|read|study|implement|test|check|deadline|due|please)\b/i.test(s)).slice(0,12).map(s=>redactForInference(s).slice(0,350));
 return {quarantined:false,pages:parsed.pages,summary:redactForInference(extraction.summary),checklist:asks,deadline:extraction.deadline,note:'Text extraction on the NexusLife server, not solely on your device, not an attachment review or verified commitment. Dates and checklist lines are unconfirmed. Nothing is saved or sent to an AI provider. No OCR.'};
}
