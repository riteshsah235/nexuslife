import{localComputeAdmission}from'./computeAdmission.js';
// Optional staged runtime adapter. No server import or dependency installation.
// Empty environment and bounded pipes/time, but native runtime is not an OS
// egress sandbox. Never call with real sources before deployment acceptance.
import{spawn}from'node:child_process';import{fileURLToPath}from'node:url';import{validVectors}from'./semanticIndexStage.js';
export function createSemanticProcessStage({timeoutMs=120000}={}){
 if(!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw Error('Invalid semantic timeout');let active=false;
 return async texts=>{
  if(active)throw Error('Local semantic worker busy');
  if(!Array.isArray(texts)||texts.length<1||texts.length>128||texts.some(t=>typeof t!=='string'||!t||t.length>400)||Buffer.byteLength(JSON.stringify(texts))>225000)throw Error('Bounded semantic input required');
  const release=localComputeAdmission.acquire('semantic');active=true;
  try{return await new Promise((resolve,reject)=>{
   const worker=fileURLToPath(new URL('../stage/semantic-runtime/worker.mjs',import.meta.url)),child=spawn(process.execPath,['--max-old-space-size=96',worker],{env:{},stdio:['pipe','pipe','pipe']});let output='',done=false,failed=false;
   const fail=()=>{if(done||failed)return;failed=true;child.kill('SIGKILL');};
   const timer=setTimeout(fail,timeoutMs);child.on('error',fail);child.stdin.on('error',fail);
   child.stderr.on('data',()=>{}); // Never surface runtime errors or source text.
   child.stdout.on('data',b=>{output+=b;if(Buffer.byteLength(output)>1500000)fail();});
   child.on('close',code=>{if(done)return;done=true;clearTimeout(timer);try{const result=JSON.parse(output);if(failed||code!==0||!validVectors(result.vectors,texts.length))throw Error('Invalid output');resolve(result.vectors);}catch{reject(Error('Local embedding unavailable'));}});
   child.stdin.end(JSON.stringify(texts));
  });}finally{active=false;release();}
 };
}
