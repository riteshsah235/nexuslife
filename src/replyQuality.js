// Transparent pattern checks, not a semantic judge or proof of a good reply.
// Extracted requests remain untrusted. No tool access or approval decisions here.
const STOP=new Set('please could would should about their there these those thanks thank email message reply respond review attached attachment this that with from have your you the and for can will'.split(' '));
const tokens=t=>[...new Set((String(t||'').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>!STOP.has(w)))];
export function assessReplyQuality({draft,extraction,sourceChecklist}){
 const body=String(draft?.bodyText||''),request=String(extraction?.request||''),terms=tokens(request),present=terms.filter(t=>body.toLowerCase().includes(t));
 const findings=[];
 if(draft?.needsInput)findings.push({kind:'decision-needed',level:'review',text:'The reply is an acknowledgement only. Your answer to the displayed question is still needed.'});
 if(terms.length&&!draft?.needsInput&&present.length===0)findings.push({kind:'request-coverage',level:'review',text:'No distinctive request words appear in this reply. Check that it answers the ask rather than only acknowledging the message.'});
 if(/\b(?:i(?:'ve| have)?|we(?:'ve| have)?)\s+(?:already\s+)?(?:paid|submitted|sent|booked|completed|approved|transferred|cancelled|canceled)\b/i.test(body))findings.push({kind:'unverified-completion',level:'review',text:'The reply claims a completed action. Verify it yourself before using the text; NexusLife has not performed that action.'});
 if(/\b(?:i|we)\s+(?:will|shall|promise to|agree to)\b/i.test(body))findings.push({kind:'commitment',level:'review',text:'The reply makes a commitment. Confirm that it is your decision before using the text.'});
 if(/\b(?:idiot|stupid|shut up|moron)\b/i.test(body))findings.push({kind:'tone',level:'review',text:'The reply contains potentially rude wording. Review the tone.'});
 if(sourceChecklist?.items?.length>1)findings.push({kind:'multiple-asks',level:'review',text:'Several possible source actions were found. Check each against the reply; word overlap does not establish completeness.'});
 return{version:1,findings,modelReview:draft?.modelReview,needsReview:findings.length>0||!!draft?.modelReview?.findings?.length,signals:{requestWords:terms.length,matchedRequestWords:present.length,possibleSourceActions:sourceChecklist?.items?.length||0},note:'Pattern-based review hints, not a completeness score, tone approval, verified action or permission to send. Can miss omissions and false claims. Original source and your decisions take priority.'};
}
