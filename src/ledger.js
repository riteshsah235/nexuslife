import{redactForInference}from'./llm/provider.js';
import{heuristicExtract}from'./reader.js';
// Mail evidence only, never a transaction, bill confirmation or payment authority.
const AMOUNT=/(?:₹|\bRs\.?|\bINR\b|\$|\bUSD\b|€|\bEUR\b|£|\bGBP\b)\s?\d[\d,]*(?:\.\d{1,2})?/gi;
const MONEY=/\b(invoice|receipt|payment|paid|charge[ds]?|billed|billing|refund|order (confirm|placed|shipped)|subscription|renewal|renews?|purchase|debited|credited|transaction)\b/i;
function dates(text,today){
 const found=[];
 // Only complete ISO calendar dates next to a named financial due/renewal cue.
 // Relative dates and locale-ambiguous numeric forms remain source text.
 const rx=/\b(due(?:\s+date)?|renewal(?:\s+date)?|renews?|expires?|pay\s+by|payment\s+by)\s*(?:is\s+|on\s+|by\s+|:\s*)?(20\d{2}-\d{2}-\d{2})\b/gi;
 for(const m of text.matchAll(rx)){
  const date=m[2];if(!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
  const days=Math.round((Date.parse(date)-Date.parse(today))/86400000);
  const type=/renew/i.test(m[1])?'renewal':/expire/i.test(m[1])?'expiry':'due';
  found.push({date,type,text:m[0],sourceStart:m.index,sourceEnd:m.index+m[0].length,status:days<0?'past-date':days===0?'today':days<=7?'within-seven-days':'later',unconfirmed:true});if(found.length>=5)break;
 }
 return found;
}
export function deriveLedger(events,{now=new Date(),timezone='Asia/Calcutta'}={}){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const entries=[],notices=[];let withoutAmount=0,quarantined=0;
 for(const event of events.slice(-500)){
  const text=[event.subject,event.snippet,event.bodyText].filter(v=>typeof v==='string').join('\n').slice(0,20000);
  if(!MONEY.test(text))continue;
  if(event.extraction?.injectionSuspected||heuristicExtract(text).injectionSuspected){quarantined++;continue;}
  const amountCandidates=[...text.matchAll(AMOUNT)].slice(0,8).map(m=>({text:m[0].trim(),sourceStart:m.index,sourceEnd:m.index+m[0].length,unconfirmed:true}));
  const dateMentions=dates(text,today);
  const kind=/\brefund(?:ed)?\b/i.test(text)?'refund mention':/\b(renewal|renews?|subscription)\b/i.test(text)?'subscription or renewal mention':/\b(receipt|paid|debited|credited)\b/i.test(text)?'payment or receipt mention':'invoice or payment mention';
  const entry={id:'ledger-'+event.id,eventId:event.id,userId:event.userId,label:redactForInference(event.subject||'Payment-related message').slice(0,180),kind,
   amountText:amountCandidates[0]?.text||null,amountCandidates,amountUnconfirmed:true,dateMentions,
   source:{subject:redactForInference(event.subject||'(no subject)'),from:redactForInference(event.fromName||event.from||''),date:event.date||event.receivedAt||null,demo:!!event.demo},createdAt:event.receivedAt||event.date||null};
  if(!amountCandidates.length){withoutAmount++;if(dateMentions.length)notices.push(entry);continue;}
  entries.push(entry);
 }
 const sort=(a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''));entries.sort(sort);notices.sort(sort);
 const dueAlerts=[...entries,...notices].flatMap(e=>e.dateMentions.filter(d=>d.status!=='later').map(d=>({...d,eventId:e.eventId,label:e.label,kind:e.kind}))).slice(0,20);
 return{entries,notices,withoutAmount,quarantined,dueAlerts,today,timezone,limits:{messages:500,charactersPerMessage:20000,amountsPerMessage:8,datesPerMessage:5,alerts:20},sourceFormat:'Evidence offsets refer to subject, snippet and body joined with newline characters. Only explicit ISO dates beside due/renewal/expiry wording are parsed. No relative-date guessing.'};
}
