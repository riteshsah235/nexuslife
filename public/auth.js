/* Login and create-account page. Passwords go directly to Firebase; sessions come from the server. */
const $=s=>document.querySelector(s);
let status=null,mode=location.pathname==='/signup'?'signup':'login';
async function api(path,o={}){const r=await fetch(path,{headers:{'content-type':'application/json','x-nexuslife-request':'1'},...o});const d=await r.json().catch(()=>({}));if(!r.ok)throw new Error(d.error||`request failed (${r.status})`);return d;}
async function firebase(action,body){
  const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:'+action+'?key='+encodeURIComponent(status.emailAuth.apiKey),{method:'POST',credentials:'omit',headers:{'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(20000)});
  const d=await r.json();
  if(!r.ok){const c=d.error?.message||'';
    if(c.startsWith('WEAK_PASSWORD'))throw new Error('Use at least 12 characters, with upper and lower case letters and a number.');
    if(c.includes('TOO_MANY')||c.includes('QUOTA'))throw new Error('Email service limit reached. Please wait and try later.');
    if(c.includes('EMAIL_EXISTS'))throw new Error('Could not create this account. Try logging in or password reset.');
    throw new Error('Could not complete this step. Check your email and password, or try password reset.');}
  return d;}
function setMode(m){
  mode=m;const s=m==='signup';
  $('#tab-login').setAttribute('aria-selected',String(!s));$('#tab-signup').setAttribute('aria-selected',String(s));
  $('#auth-title').textContent=s?'Create your account':'Log in';
  $('#auth-sub').textContent=s?'An account gives you a private workspace. It does not connect Gmail.':'Welcome back.';
  $('#auth-submit').textContent=s?'Create account':'Log in';
  $('#auth-password').autocomplete=s?'new-password':'current-password';
  $('#pw-help').hidden=!s;$('#email-reset').hidden=s;
  $('#passkey-btn').hidden=s;$('#pk-divider').hidden=s&&true;
  document.title=(s?'Create account':'Log in')+' | NexusLife';
  $('#email-auth-message').textContent='';$('#email-auth-message').className='msg';
  history.replaceState({},'',s?'/signup':'/login');}
function say(t,bad){const m=$('#email-auth-message');m.textContent=t;m.className='msg'+(bad?' bad':'');}
async function submit(intent){
  const email=$('#auth-email').value.trim(),password=$('#auth-password').value;
  const btns=document.querySelectorAll('#email-auth-form button');btns.forEach(b=>b.disabled=true);
  try{
    if(!email||!/^\S+@\S+\.\S+$/.test(email))throw new Error('Enter a valid email address.');
    if(intent==='reset'){await firebase('sendOobCode',{requestType:'PASSWORD_RESET',email});say('If this address has an account, check its inbox and spam folder for password reset instructions.');return;}
    if(!password)throw new Error('Enter your password.');
    if(intent==='signup'&&!/^(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{12,128}$/.test(password))throw new Error('Use at least 12 characters, with upper and lower case letters and a number.');
    const c=await firebase(intent==='signup'?'signUp':'signInWithPassword',{email,password,returnSecureToken:true});
    const info=await firebase('lookup',{idToken:c.idToken});
    const verified=info.users?.[0]?.emailVerified;
    if(!verified||intent==='resend'){
      if(verified){say('This email is already verified. Choose Log in.');return;}
      await firebase('sendOobCode',{requestType:'VERIFY_EMAIL',idToken:c.idToken});
      say('Verification email sent. Open the link in your inbox or spam folder, then return here and log in. Your workspace stays locked until verified.');return;}
    await api('/api/auth/email/session',{method:'POST',body:JSON.stringify({idToken:c.idToken})});
    location.assign('/workspace');
  }catch(e){say(e.message,true);}
  finally{$('#auth-password').value='';btns.forEach(b=>b.disabled=false);}
}
async function passkey(){
  try{if(!window.PublicKeyCredential||!window.SimpleWebAuthnBrowser)throw Error('Passkeys are not available in this browser. Use your original sign-in method.');
    const optionsJSON=await api('/api/passkeys/authenticate/options',{method:'POST',body:'{}'});
    const r=await SimpleWebAuthnBrowser.startAuthentication({optionsJSON});
    await api('/api/passkeys/authenticate/verify',{method:'POST',body:JSON.stringify(r)});
    location.assign('/workspace');
  }catch(e){say(e.name==='NotAllowedError'?'Passkey request cancelled. Your existing sign-in still works.':e.message,true);}}
(async()=>{
  for(let attempt=0;;attempt++){
    try{status=await api('/api/status');$('#auth-unavailable').hidden=true;break;}
    catch{$('#auth-unavailable').hidden=false;if(attempt>=24)return;await new Promise(r=>setTimeout(r,5000));}
  }
  if(status.mode!=='live'||status.signedIn){location.replace('/workspace');return;}
  const errs={expired:'Sign-in expired. Please start again.',cancelled:'Google sign-in was cancelled. No new access was granted.',account_mismatch:'Use the same account you signed in with.',gmail_testing_only:'Gmail connection is limited to the private trial account.',failed:'Sign-in did not complete. Please try again.'};
  const p=new URLSearchParams(location.search);
  if(p.has('auth_error'))say(errs[p.get('auth_error')]||errs.failed,true);
  $('#google-box').hidden=!status.googleConfigured;
  $('#email-box').hidden=!status.emailAuth?.enabled;
  $('#or-divider').hidden=!status.googleConfigured;
  if(!status.googleConfigured&&!status.emailAuth?.enabled)$('#auth-unavailable').hidden=false;
  document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
  $('#email-auth-form').addEventListener('submit',e=>{e.preventDefault();submit(mode);});
  $('#email-reset').addEventListener('click',()=>submit('reset'));
  $('#email-resend').addEventListener('click',()=>submit('resend'));
  $('#passkey-btn').addEventListener('click',passkey);
  setMode(mode);
})();
