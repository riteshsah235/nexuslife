// Advisory categories only. Model words never become UI instructions or grants.
import{llmJudge}from'./llm/provider.js';
const messages={
 'missing-answer':'AI review suspects an unanswered ask. Compare the source yourself.',
 'unsupported-claim':'AI review suspects a claim unsupported by supplied drafting facts.',
 commitment:'AI review suspects a commitment. Confirm it is your decision.',
 tone:'AI review suggests checking tone.',
 'decision-needed':'AI review suspects a missing personal decision. Check before using this reply.'
};
export async function judgeReply(config,facts,draft){
 if(config.enableReplyJudge!==true)return{version:1,status:'disabled',findings:[]};
 if(config.inferenceApproved!==true)return{version:1,status:'unavailable',findings:[]};
 try{const raw=await llmJudge(config,facts,draft),v=JSON.parse(raw);
 if(!v||Object.keys(v).length!==1||!Array.isArray(v.findings)||v.findings.length>5||new Set(v.findings).size!==v.findings.length||v.findings.some(k=>!Object.hasOwn(messages,k)))throw Error('Invalid judge');
 return{version:1,status:'advisory',findings:v.findings.map(kind=>({kind,text:messages[kind]}))};
 }catch{return{version:1,status:'unavailable',findings:[]};}
}

export function validModelReview(r){return r===undefined||!!r&&r.version===1&&['disabled','unavailable','advisory'].includes(r.status)&&Array.isArray(r.findings)&&r.findings.length<=5&&new Set(r.findings.map(f=>f?.kind)).size===r.findings.length&&r.findings.every(f=>f&&Object.hasOwn(messages,f.kind)&&f.text===messages[f.kind])&&(r.status==='advisory'||r.findings.length===0);}
