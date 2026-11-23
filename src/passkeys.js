// Optional credential for an existing identity only. No email-based identity merge,
// no account creation and no replacement of provider recovery.
import crypto from'node:crypto';
import{generateRegistrationOptions,verifyRegistrationResponse,generateAuthenticationOptions,verifyAuthenticationResponse}from'@simplewebauthn/server';
import{hasFreshStepUp}from'./delegationChange.js';
const keyId=id=>'pk-'+crypto.createHash('sha256').update(id).digest('hex');
export function passkeyService({store,audit,baseUrl,verifyRegister=verifyRegistrationResponse,verifyAuthenticate=verifyAuthenticationResponse,clock=()=>Date.now()}){
 const origin=new URL(baseUrl).origin,rpID=new URL(origin).hostname;
 if(!origin.startsWith('https:')&&rpID!=='localhost')throw Error('Passkeys require HTTPS');
 const now=()=>new Date(clock()).toISOString();
 async function begin({purpose,session,binding}){
  if(purpose==='register'&&(!session||session.userId==='demo-user'||!hasFreshStepUp(session,clock())))throw Error('Verify your existing identity within five minutes before adding a passkey');
  const user=purpose==='register'?await store.get('users',session.userId):null;
  if(purpose==='register'&&!user)throw Error('Workspace identity unavailable');
  const existing=user?await store.findBy('passkeys',{userId:user.id}):[];if(existing.length>=5)throw Error('At most five passkeys per workspace');
  const options=user?await generateRegistrationOptions({rpName:'NexusLife',rpID,userID:new Uint8Array(crypto.createHash('sha256').update(user.id).digest()),userName:user.email,attestationType:'none',excludeCredentials:existing.map(p=>({id:p.credentialId})),authenticatorSelection:{residentKey:'required',userVerification:'required'}}):await generateAuthenticationOptions({rpID,userVerification:'required'});
  await store.mutate(async tx=>{await tx.remove('passkeyChallenges',c=>Date.parse(c.expiresAt)<=clock()||c.id===binding);if((await tx.all('passkeyChallenges')).length>=500)throw Error('Try signing in later');await tx.insert('passkeyChallenges',{id:binding,userId:user?.id||null,sessionId:session?.id||null,purpose,challenge:options.challenge,expiresAt:new Date(clock()+300000).toISOString()});});
  return options;
 }
 async function finish({purpose,session,binding,response}){
  if(!response||typeof response.id!=='string'||response.id.length>2048)throw Error('Invalid passkey response');
  return store.mutate(async tx=>{
   const c=await tx.get('passkeyChallenges',binding);if(!c||c.purpose!==purpose||Date.parse(c.expiresAt)<=clock())throw Error('Passkey challenge expired. Start again');
   // Consume before parsing/signature checks. Failed attempts cannot be replayed.
   await tx.remove('passkeyChallenges',x=>x.id===binding);
   if(purpose==='register'){
    const liveSession=session?await tx.get('sessions',session.id):null;
    if(!liveSession||liveSession.userId!==session.userId||!hasFreshStepUp(liveSession,clock())||!session||c.sessionId!==session.id||c.userId!==session.userId||!hasFreshStepUp(session,clock()))return{error:'Verify your existing identity again'};
    if((await tx.findBy('passkeys',{userId:session.userId})).length>=5)return{error:'Passkey limit reached'};
    let v;try{v=await verifyRegister({response,expectedChallenge:c.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true});}catch{return{error:'Passkey registration was not verified'};}
    if(!v.verified||!v.registrationInfo)return{error:'Passkey registration was not verified'};
    const r=v.registrationInfo,p=r.credential,id=keyId(p.id);if(await tx.get('passkeys',id))return{error:'This passkey is already registered'};
    await tx.insert('passkeys',{id,userId:session.userId,credentialId:p.id,publicKey:Buffer.from(p.publicKey).toString('base64url'),counter:p.counter,transports:p.transports||[],deviceType:r.credentialDeviceType,backedUp:r.credentialBackedUp,createdAt:now()});
    await new audit.constructor(tx)._append(session.userId,'passkey.registered',{passkeyId:id});return{ok:true};
   }
   const p=await tx.get('passkeys',keyId(response.id));if(!p||!await tx.get('users',p.userId))return{error:'Passkey was not verified. Use your original sign-in method'};
   const expectedHandle=crypto.createHash('sha256').update(p.userId).digest('base64url');if(response.response?.userHandle!==expectedHandle)return{error:'Passkey identity was not verified'};
   let v;try{v=await verifyAuthenticate({response,expectedChallenge:c.challenge,expectedOrigin:origin,expectedRPID:rpID,requireUserVerification:true,credential:{id:p.credentialId,publicKey:new Uint8Array(Buffer.from(p.publicKey,'base64url')),counter:p.counter,transports:p.transports}});}catch{return{error:'Passkey was not verified'};}
   if(!v.verified)return{error:'Passkey was not verified'};
   await tx.update('passkeys',p.id,{counter:v.authenticationInfo.newCounter,lastUsedAt:now()});await new audit.constructor(tx)._append(p.userId,'account.signed_in',{provider:'passkey',passkeyId:p.id});
   // Session creation shares the credential verification transaction, so a
   // simultaneous removal cannot revive a deleted credential or workspace.
   const sessionId='sess_'+crypto.randomBytes(24).toString('hex');if(session)await tx.remove('sessions',s=>s.id===session.id);await tx.insert('sessions',{id:sessionId,userId:p.userId,createdAt:now(),expiresAt:new Date(clock()+3600000).toISOString(),stepUpAt:now()});return{ok:true,userId:p.userId,sessionId};
  });
 }
 async function list(userId){return(await store.findBy('passkeys',{userId})).map(({id,createdAt,lastUsedAt,deviceType,backedUp})=>({id,createdAt,lastUsedAt,deviceType,backedUp}));}
 async function remove({id,session}){if(!hasFreshStepUp(session,clock()))throw Error('Verify your identity within five minutes before removing a passkey');return store.mutate(async tx=>{const live=await tx.get('sessions',session.id);if(!live||live.userId!==session.userId||!hasFreshStepUp(live,clock()))throw Error('Verify your identity again');const p=await tx.get('passkeys',id);if(!p||p.userId!==session.userId)return false;await tx.remove('passkeys',x=>x.id===id);await tx.remove('sessions',s=>s.userId===session.userId&&s.id!==session.id);await new audit.constructor(tx)._append(session.userId,'passkey.removed',{passkeyId:id,otherSessionsRevoked:true});return true;});}
 return{begin,finish,list,remove};
}
