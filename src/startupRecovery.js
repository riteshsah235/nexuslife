// Defer recovery while maintenance is active; keep health and503responses up.
// Fenced recovery is retried in a fresh worker tick before any queued work.
import {MaintenanceFenced} from './maintenanceGate.js';
export function createStartupRecovery(runScope,recover){
 let ready=false,pending;
 return {isReady(){return ready;},async ensure(){
  if(ready)return true;
  if(!pending)pending=(async()=>{try{await runScope(recover);ready=true;return true;}catch(err){if(err instanceof MaintenanceFenced)return false;throw err;}finally{pending=null;}})();
  return pending;
 }};
}
