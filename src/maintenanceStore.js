// Isolated request/worker-scoped facade. No live imports.
// A single ticket must cover the entire request/job, including provider waits.
import{MaintenanceGate,MaintenanceFenced}from'./maintenanceGate.js';
export class MaintenanceStore{
 constructor(raw,gate,ticket,inside=false){this.raw=raw;this.gate=gate;this.ticket=ticket;this.inside=inside;}
 static async open(raw){const gate=new MaintenanceGate(raw);return new MaintenanceStore(raw,gate,await gate.ticket());}
 deny(name){if(name==='maintenance')throw new MaintenanceFenced('Gate state requires separate control workflow');}
 async all(name){this.deny(name);return this.raw.all(name);}
 async get(name,id){this.deny(name);return this.raw.get(name,id);}
 async findBy(name,match){this.deny(name);return this.raw.findBy(name,match);}
 async find(name,predicate){this.deny(name);return this.raw.find(name,predicate);}
 async findOne(name,predicate){this.deny(name);return this.raw.findOne(name,predicate);}
 async mutate(work){if(this.inside)return work(this);return this.gate.commit(this.ticket,tx=>work(new MaintenanceStore(tx,this.gate,this.ticket,true)));}
 async insert(name,doc){this.deny(name);return this.mutate(tx=>tx.raw.insert(name,doc));}
 async update(name,id,patch){this.deny(name);return this.mutate(tx=>tx.raw.update(name,id,patch));}
 async remove(name,predicate){this.deny(name);return this.mutate(tx=>tx.raw.remove(name,predicate));}
 async upsertBy(name,match,doc){this.deny(name);return this.mutate(tx=>tx.raw.upsertBy(name,match,doc));}
 async insertOnce(name,match,doc){this.deny(name);return this.mutate(tx=>tx.raw.insertOnce(name,match,doc));}
}
