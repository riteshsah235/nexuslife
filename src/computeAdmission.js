// One memory-heavy local child at a time in this server process. Not a cgroup
// or cross-process/multi-instance semaphore, and not a host-memory guarantee.
export function createComputeAdmission(){let held=null;return Object.freeze({acquire(kind){if(!['pdf','semantic'].includes(kind))throw Error('Unsupported compute task');if(held)throw Error('A local PDF or semantic task is already running. Try again shortly');const token=Symbol(kind);held=token;let released=false;return()=>{if(!released&&held===token){released=true;held=null;}};}});}
export const localComputeAdmission=createComputeAdmission();
