import{financialAmounts,financialDates}from'./financialEvidence.js';
import{redactForInference}from'./llm/provider.js';
import{heuristicExtract}from'./reader.js';
// Mail evidence only, never a transaction, bill confirmation or payment authority.

const MONEY=/\b(invoice|receipt|payment|paid|charge[ds]?|billed|billing|refund|order (confirm|placed|shipped)|subscription|renewal|renews?|purchase|debited|credited|transaction)\b/i;
export function deriveLedger(events,{now=new Date(),timezone='Asia/Calcutta'}={}){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const entries=[],notices=[];let withoutAmount=0,quarantined=0;
 for(const event of events.slice(-500)){
  const text=[event.subject,event.snippet,event.bodyText].filter(v=>typeof v==='string').join('\n').slice(0,20000);
  if(!MONEY.test(text))continue;
  if(event.extraction?.injectionSuspected||heuristicExtract(text).injectionSuspected){quarantined++;continue;}
  const amountCandidates=financialAmounts(text);
  const dateMentions=financialDates(text,today);
  const kind=/\brefund(?:ed)?\b/i.test(text)?'refund mention':/\b(renewal|renews?|subscription)\b/i.test(text)?'subscription or renewal mention':/\b(receipt|paid|debited|credited)\b/i.test(text)?'payment or receipt mention':'invoice or payment mention';
  const entry={id:'ledger-'+event.id,eventId:event.id,userId:event.userId,label:redactForInference(event.subject||'Payment-related message').slice(0,180),kind,
   amountText:amountCandidates[0]?.text||null,amountCandidates,amountUnconfirmed:true,dateMentions,
   source:{subject:redactForInference(event.subject||'(no subject)'),from:redactForInference(event.fromName||event.from||''),date:event.date||event.receivedAt||null,demo:!!event.demo},createdAt:event.receivedAt||event.date||null};
  if(!amountCandidates.length){withoutAmount++;if(dateMentions.length)notices.push(entry);continue;}
  entries.push(entry);
 }
 const sort=(a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''));entries.sort(sort);notices.sort(sort);
 const dueAlerts=[...entries,...notices].flatMap(e=>e.dateMentions.filter(d=>d.status!=='later').map(d=>({...d,eventId:e.eventId,label:e.label,kind:e.kind}))).slice(0,20);
 return{entries,notices,withoutAmount,quarantined,dueAlerts,today,timezone,limits:{messages:500,charactersPerMessage:20000,amountsPerMessage:8,datesPerMessage:5,alerts:20},sourceFormat:'Evidence offsets refer to subject, snippet and body joined with newline characters. Only explicit ISO or English month dates with a stated year beside due/renewal/expiry wording are parsed. No relative dates, guessed year, numeric date locale or recurring schedules. Amount role labels are nearby word matches, not verified totals.'};
}
