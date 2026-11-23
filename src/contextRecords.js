// Explicit owner-authored structured context. Sources are saved references, not
// verified facts, permissions, tasks or instructions to an agent/model.
export function validateContextRecord(input){
 if(!input||!['context','decision'].includes(input.kind)||!['active','superseded'].includes(input.status))throw Error('Choose a context type and status');
 const title=typeof input.title==='string'?input.title.trim():'',text=typeof input.text==='string'?input.text.trim():'';
 if(!title||title.length>160||!text||text.length>4000)throw Error('Title: 1 to 160 characters; notes: 1 to 4000 characters');
 const sourceIds=input.sourceIds??[];if(!Array.isArray(sourceIds)||sourceIds.length>5||sourceIds.some(s=>typeof s!=='string'||!s||s.length>200)||new Set(sourceIds).size!==sourceIds.length)throw Error('Choose up to five distinct saved message references');
 return{version:1,kind:input.kind,status:input.status,title,text,sourceIds};
}
export async function validateContextSources(store,userId,sourceIds){for(const id of sourceIds){const e=await store.get('events',id);if(!e||e.userId!==userId)throw Error('A source message is unavailable in this workspace');}}
export async function readContextRecords({store,userId,box,dek}){
 const records=[];let unavailable=0;
 for(const row of(await store.findBy('contextRecords',{userId})).slice(-100)){
  if(row.userId!==userId){unavailable++;continue;}
  try{const r=validateContextRecord(JSON.parse(box.decrypt(dek,row.encRecord)));const sources=[];for(const id of r.sourceIds){const e=await store.get('events',id);sources.push({id,available:!!e&&e.userId===userId});}records.push({...r,id:row.id,createdAt:row.createdAt,updatedAt:row.updatedAt,sources});}catch{unavailable++;}
 }
 return{records:records.reverse(),unavailable,note:'Private encrypted owner-authored context and decisions. Source references point to saved messages, not current provider state or verified facts. Active is a label, not authority to act. Nothing becomes a task, grant or model instruction. Superseded records stay visible until deleted. At most the latest 100 records are shown.'};
}
