// One generation follows each request/job across awaits and provider callbacks.
// No HTTP control surface: operators must use a separately authorized workflow.
import {AsyncLocalStorage} from 'node:async_hooks';
import {MaintenanceStore} from './maintenanceStore.js';
import {MaintenanceFenced} from './maintenanceGate.js';
const reads=new Set(['all','get','findBy','find','findOne']);
const writes=new Set(['mutate','insert','update','remove','upsertBy','insertOnce']);
export function createMaintenanceRuntime(raw){
 const context=new AsyncLocalStorage();
 const store=new Proxy({}, {get(_target,key){
  if(!reads.has(key)&&!writes.has(key))return undefined;
  return (...args)=>{
   const scoped=context.getStore();
   if(scoped)return scoped[key](...args);
   if(writes.has(key))return Promise.reject(new MaintenanceFenced('Mutation requires request or worker scope'));
   if(args[0]==='maintenance')return Promise.reject(new MaintenanceFenced('Control state requires operator workflow'));
   return raw[key](...args);
  };
 }});
 const run=async work=>{if(context.getStore())return work();const scoped=await MaintenanceStore.open(raw);return context.run(scoped,work);};
 return {store,run,runJob:work=>context.exit(()=>run(work))};
}
