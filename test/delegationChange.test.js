import test from 'node:test';import assert from 'node:assert/strict';import{delegationChange,hasFreshStepUp}from'../src/delegationChange.js';
test('Never is most restrictive, partial settings merge and loosening is explicit',()=>{
 assert.equal(delegationChange({'draft.create':'L4'},{'draft.create':'L2'}).loosens,true);assert.equal(delegationChange({'draft.create':'L2'},{'draft.create':'L4'}).loosens,false);assert.equal(delegationChange({'draft.create':'L3'},{'draft.create':'L1'}).loosens,false);assert.equal(delegationChange({'draft.create':'L1'},{'draft.create':'L2'}).loosens,true);assert.equal(delegationChange({'mail.read':'L0'},{'draft.create':'L4'}).levels['mail.read'],'L0');assert.throws(()=>delegationChange({},{payment:'L3'}));
});
test('only explicit recent step-up timestamp counts, not session or login time',()=>{
 const now=Date.parse('2026-11-23T10:00:00Z');for(const session of [{},{createdAt:new Date(now).toISOString()},{stepUpAt:'bad'},{stepUpAt:new Date(now+1).toISOString()},{stepUpAt:new Date(now-300001).toISOString()}])assert.equal(hasFreshStepUp(session,now),false);assert.equal(hasFreshStepUp({stepUpAt:new Date(now-300000).toISOString()},now),true);
});
test('Google step-up requests identity only, max_age zero and PKCE, never new Gmail scopes',async()=>{
 const{authUrl}=await import('../src/google/oauth.js');const{loadConfig}=await import('../src/config.js');const url=new URL(authUrl({config:loadConfig({GOOGLE_CLIENT_ID:'synthetic'}),redirectUri:'https://example.invalid/callback',state:'state',nonce:'nonce',challenge:'challenge',purpose:'stepup'}));assert.equal(url.searchParams.get('max_age'),'0');assert.equal(url.searchParams.get('scope'),'openid email profile');assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('prompt'),'select_account');
});
test('deletion auto level is rejected, Never remains available',()=>{
 assert.throws(()=>delegationChange({},{'delete.email':'L3'}));assert.equal(delegationChange({},{'delete.email':'L4'}).loosens,false);
});
