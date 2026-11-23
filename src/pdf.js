import {Worker} from 'node:worker_threads';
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
 active=true;try{return await readPdfIsolated(base64);}finally{active=false;}
}
async function readPdfIsolated(base64) {
 if(typeof base64!=='string' || base64.length>684000 || !/^[A-Za-z0-9+/=]+$/.test(base64))throw Error('Choose a PDF under 500 KB');
 const data=Buffer.from(base64,'base64');
 if(data.length>512000 || !data.subarray(0,5).equals(Buffer.from('%PDF-')))throw Error('Choose a PDF under 500 KB');
 const parsed=await new Promise((resolve,reject)=>{
  const w=new Worker(new URL('./pdfWorker.js',import.meta.url),{workerData:base64,env:{},execArgv:[],resourceLimits:{maxOldGenerationSizeMb:64,maxYoungGenerationSizeMb:16}});
  const timer=setTimeout(()=>{w.terminate();reject(Error('PDF processing timed out'));},5000);
  w.once('message',r=>{clearTimeout(timer);w.terminate();r.error?reject(Error(r.error)):resolve(r);});
  w.once('error',()=>{clearTimeout(timer);reject(Error('PDF parser could not process this file'));});
  w.once('exit',code=>{if(code!==0){clearTimeout(timer);reject(Error('PDF parser stopped before completion'));}});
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
