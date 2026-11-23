// Display-only plain text. Never render input as HTML or follow its links.
(function(root){
 const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',rsquo:"'",lsquo:"'",ldquo:'"',rdquo:'"',ndash:'-',mdash:'-',hellip:'...'};
 function plainPreview(value){
  let s=String(value ?? '').slice(0,20000);
  s=s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,(all,key)=>{
   if(key[0]==='#'){const n=key[1]?.toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);return n>0&&n<=0x10ffff&&!((n>=0xd800&&n<=0xdfff))?String.fromCodePoint(n):' ';}
   return entities[key.toLowerCase()] ?? all;
  });
  return s.replace(/!\[[^\]]*\]\([^)]*\)/g,' ')
   .replace(/\[([^\]]+)\]\([^)]*\)/g,'$1')
   .replace(/<[^>]*>/g,' ')
   .replace(/https?:\/\/[^\s)\]>]+/gi,'[link omitted]')
   .replace(/(?:^|\s)[*_`#=-]{2,}(?=\s|$)/g,' ')
   .replace(/[\u200b-\u200f\u2060\ufeff\u034f]/g,'')
   .replace(/\s+/g,' ').trim();
 }
 root.plainPreview=plainPreview;
})(globalThis);
