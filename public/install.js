// Installability without offline private-data caching or push permissions.
if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('/sw.js').catch(()=>{});
let installPrompt;
const setup=()=>{
 const button=document.getElementById('install-app');const note=document.getElementById('install-note');if(!button||!note)return;
 const online=()=>{const n=document.getElementById('network-note');if(n)n.hidden=navigator.onLine;};
 online();window.addEventListener('online',online);window.addEventListener('offline',online);
 window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;button.hidden=false;});
 button.addEventListener('click',async()=>{if(!installPrompt)return;await installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;button.hidden=true;});
 window.addEventListener('appinstalled',()=>{button.hidden=true;note.textContent='Installed on this device. Sign-in and internet are still required. No private offline cache or push notifications.';});
};
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',setup);else setup();
