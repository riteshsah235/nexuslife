const t=document.getElementById('menu-toggle'),n=document.getElementById('site-nav');
if(t&&n){t.addEventListener('click',()=>{const o=n.classList.toggle('open');t.setAttribute('aria-expanded',String(o));});n.addEventListener('click',e=>{if(e.target.closest('a'))n.classList.remove('open');});}
