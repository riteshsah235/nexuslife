// Narrow application-level task capability, not OS/IAM isolation. The broker
// retains credentials; workers receive only fixed-source read callbacks.
import{createHash}from'node:crypto';
const digest=e=>createHash('sha256').update(JSON.stringify(e)).digest('hex');
export function workflowCapabilities(services,event,{clock=()=>performance.now(),ttlMs=300000}={}){
 if(!event?.id||!event.userId||!Number.isFinite(ttlMs)||ttlMs<=0||ttlMs>300000)throw Error('Invalid read capability');
 const source=structuredClone(event),hash=digest(source),expires=clock()+ttlMs;
 let revoked=false;const count={getBusy:0,calendarStatus:0},result={};
 for(const name of ['getBusy','calendarStatus'])if(typeof services[name]==='function')result[name]=async provided=>{
   if(revoked||clock()>=expires||digest(provided)!==hash||count[name]>=3)throw Error('Read capability expired or source changed');
   count[name]++;const value=await services[name](structuredClone(source));
   if(revoked||clock()>=expires)throw Error('Read capability expired');
   return structuredClone(value);
 };
 return{services:Object.freeze(result),revoke(){revoked=true;}};
}
