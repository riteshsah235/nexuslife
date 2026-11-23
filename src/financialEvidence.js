// Templates only. Preserve evidence spans and ambiguity, never choose a payable
// total, infer a currency/date locale, or treat a message as payment authority.
const MONTHS={january:1,jan:1,february:2,feb:2,march:3,mar:3,april:4,apr:4,may:5,june:6,jun:6,july:7,jul:7,august:8,aug:8,september:9,sep:9,sept:9,october:10,oct:10,november:11,nov:11,december:12,dec:12};
const MONEY='(?:₹|Rs\\.?|INR|\\$|USD|€|EUR|£|GBP)';
const NUMBER='\\d[\\d,]*(?:\\.\\d{1,2})?';
export function financialAmounts(text){
 const rx=new RegExp('(?<![\\p{L}\\p{N}.,])(?:'+MONEY+'\\s?'+NUMBER+'|'+NUMBER+'\\s+(?:INR|USD|EUR|GBP)\\b)(?![\\p{L}\\p{N}]|[.,]\\d)','giu');
 return[...text.matchAll(rx)].slice(0,8).map(m=>{
  const before=text.slice(Math.max(0,m.index-32),m.index);
  const cue=before.match(/\b(subtotal|tax|gst|vat|total|amount\s+due|balance\s+due|refund|discount)\s*(?:amount\s*)?[:=\-]?\s*$/i);
  return{text:m[0].trim(),sourceStart:m.index,sourceEnd:m.index+m[0].length,role:cue?cue[1].toLowerCase().replace(/\s+/g,'-'):'unclassified',roleUnconfirmed:true,unconfirmed:true};
 });
}
function explicitDate(raw){
 if(/^20\d{2}-\d{2}-\d{2}$/.test(raw))return raw;
 const dayFirst=raw.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([a-z]+)\.?\s+(20\d{2})$/i),monthFirst=raw.match(/^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})$/i);
 if(!dayFirst&&!monthFirst)return null;
 const m=dayFirst?MONTHS[dayFirst[2].toLowerCase()]:MONTHS[monthFirst[1].toLowerCase()],d=Number(dayFirst?dayFirst[1]:monthFirst[2]),y=dayFirst?dayFirst[3]:monthFirst[3];
 return m?`${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`:null;
}
export function financialDates(text,today){
 const rx=/\b(due(?:\s+date)?|renewal(?:\s+date)?|renews?|expires?|pay\s+by|payment\s+by)\s*(?:is\s+|on\s+|by\s+|:\s*)?(20\d{2}-\d{2}-\d{2}|\d{1,2}(?:st|nd|rd|th)?\s+[a-z]{3,9}\.?\s+20\d{2}|[a-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+20\d{2})\b/gi;
 const result=[];for(const m of text.matchAll(rx)){
  const date=explicitDate(m[2]);if(!date||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)continue;
  const days=Math.round((Date.parse(date)-Date.parse(today))/86400000),type=/renew/i.test(m[1])?'renewal':/expire/i.test(m[1])?'expiry':'due';
  result.push({date,type,text:m[0],sourceStart:m.index,sourceEnd:m.index+m[0].length,status:days<0?'past-date':days===0?'today':days<=7?'within-seven-days':'later',unconfirmed:true});if(result.length>=5)break;
 }return result;
}
