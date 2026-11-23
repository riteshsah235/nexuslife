// Isolated maintenance fencing prototype, not imported by the server.
// Every real writer/worker must adopt this contract before it provides safety.
const ID='workspace-maintenance-v1';
const RUNNING={id:ID,version:1,phase:'running',generation:0};
const valid=s=>s&&s.version===1&&['running','maintenance'].includes(s.phase)&&Number.isSafeInteger(s.generation)&&s.generation>=0;
export class MaintenanceFenced extends Error{}
export class MaintenanceGate{
 constructor(raw){if(!raw?.mutate)throw Error('Transactional gate required');this.raw=raw;}
 async state(tx=this.raw){const s=await tx.get('maintenance',ID)||RUNNING;if(!valid(s))throw new MaintenanceFenced('Maintenance state invalid');return s;}
 // Acquire before pure read/compute work, then recheck inside every mutation.
 async ticket(){return this.raw.mutate(async tx=>{const s=await this.state(tx);if(s.phase!=='running')throw new MaintenanceFenced('Maintenance active');return{version:1,generation:s.generation};});}
 async commit(ticket,work){return this.raw.mutate(async tx=>{const s=await this.state(tx);if(!ticket||ticket.version!==1||ticket.generation!==s.generation||s.phase!=='running')throw new MaintenanceFenced('Stale work fenced');return work(tx);});}
 async pause(){return this.raw.mutate(async tx=>{const s=await this.state(tx);if(s.phase==='maintenance')return{generation:s.generation,phase:s.phase};const next={...s,phase:'maintenance',generation:s.generation+1};await tx.upsertBy('maintenance',{id:ID},next);return{generation:next.generation,phase:next.phase};});}
 async during(generation,work){return this.raw.mutate(async tx=>{const s=await this.state(tx);if(s.phase!=='maintenance'||s.generation!==generation)throw new MaintenanceFenced('Maintenance lease changed');return work(tx);});}
 async resume(generation){return this.raw.mutate(async tx=>{const s=await this.state(tx);if(s.phase!=='maintenance'||s.generation!==generation)throw new MaintenanceFenced('Maintenance lease changed');const next={...s,phase:'running',generation:s.generation+1};await tx.upsertBy('maintenance',{id:ID},next);return{generation:next.generation,phase:next.phase};});}
}
