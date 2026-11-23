// Optional scheduling of saved, apparently low-priority sources. No provider or
// model batching. Classification is conservative but fallible, never authority.
import{heuristicExtract}from'./reader.js';
export function lowPriorityBatchAt(message,now,tzOffsetMinutes){
 if(!Number.isFinite(now)||!Number.isFinite(tzOffsetMinutes)||Math.abs(tzOffsetMinutes)>840)throw Error('Invalid batch clock');
 if(Array.isArray(message.attachments)&&message.attachments.length)return null;
 const text=[message.subject,message.bodyText,message.snippet].filter(Boolean).join('\n').slice(0,14000);
 const ex=heuristicExtract(text,{now:new Date(now)});
 const risk=/\b(urgent|asap|today|tomorrow|deadline|due|expire|expiry|renewal|invoice|payment|receipt|security|password|otp|code|account|access|failed|failure|delay|delivery|cancel|meet|schedule|confirm|reply|respond|please|submit|request|action|required|rsvp|appointment|interview|exam|assessment)\b/i.test(text);
 const bulk=/\b(newsletter|unsubscribe|weekly digest|promotion|% off)\b/i.test(text);
 if(!bulk||risk||ex.injectionSuspected||ex.deadline||ex.proposedTimes.length||ex.requestedAction!=='review')return null;
 const offset=tzOffsetMinutes*60000,local=new Date(now+offset);
 let release=Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate(),12)-offset;
 if(release<=now)release+=86400000;
 return{availableAt:new Date(release).toISOString(),batch:{version:1,kind:'low-priority-noon',timezoneOffsetMinutes:tzOffsetMinutes,reason:'Bulk-reading wording without an explicit ask or risk pattern. Rules may miss urgency.'}};
}
