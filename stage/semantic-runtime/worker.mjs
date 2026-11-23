// Staged fixed-data embedding subprocess, never imported by main application.
import fs from'node:fs';import path from'node:path';import{createHash}from'node:crypto';import{fileURLToPath}from'node:url';
const here=path.dirname(fileURLToPath(import.meta.url));
try{
 let input='';for await(const b of process.stdin){input+=b;if(Buffer.byteLength(input)>225000)throw Error('Input bound');}
 const texts=JSON.parse(input);if(!Array.isArray(texts)||texts.length<1||texts.length>128||texts.some(t=>typeof t!=='string'||!t||t.length>400))throw Error('Input shape');
 const manifest=JSON.parse(fs.readFileSync(path.join(here,'model-manifest.json'),'utf8'));
 for(const f of manifest.files){const full=path.join(here,'models/minilm',f.path),s=fs.lstatSync(full);if(!s.isFile()||s.size!==f.bytes||createHash('sha256').update(fs.readFileSync(full)).digest('hex')!==f.sha256)throw Error('Artifact mismatch');}
 // Block fetch before runtime import and force offline local-only model loading.
 globalThis.fetch=()=>Promise.reject(Error('Network disabled'));
 const{pipeline,env}=await import('@huggingface/transformers');env.allowRemoteModels=false;env.localModelPath=path.join(here,'models/');env.useFSCache=false;
 const model=await pipeline('feature-extraction','minilm',{dtype:'q8',device:'cpu',local_files_only:true,session_options:{intraOpNumThreads:1,interOpNumThreads:1}});
 try{const vectors=[];for(const text of texts){const o=await model(text,{pooling:'mean',normalize:true,truncation:true,max_length:256}),v=Array.from(o.data);if(v.length!==384||v.some(n=>!Number.isFinite(n)))throw Error('Output shape');vectors.push(v);}process.stdout.write(JSON.stringify({vectors,peakRSSKiB:process.resourceUsage().maxRSS}));}finally{await model.dispose();}
}catch{process.stdout.write(JSON.stringify({error:'Local model unavailable within fixed limits'}));process.exitCode=1;}
