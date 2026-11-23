// Isolated, bounded text-only PDF extraction. No OCR, scripts, attachments,
// network resources or model calls. Parent terminates this worker on timeout.
import {fileURLToPath} from 'node:url';
import {parentPort,workerData} from 'node:worker_threads';
import {getDocument} from 'pdfjs-dist/legacy/build/pdf.mjs';
try {
 const bytes=Uint8Array.from(Buffer.from(workerData,'base64'));
 globalThis.fetch=()=>Promise.reject(Error('Network disabled in PDF reader'));
 const doc=await getDocument({data:bytes,standardFontDataUrl:fileURLToPath(new URL('../node_modules/pdfjs-dist/standard_fonts/',import.meta.url)),isEvalSupported:false,useSystemFonts:false,disableFontFace:true,disableAutoFetch:true,disableStream:true,stopAtErrors:true}).promise;
 if(doc.numPages>10)throw Error('PDF exceeds 10-page limit');
 let text='';const sources=[];
 for(let n=1;n<=doc.numPages;n++){
  const page=await doc.getPage(n);const content=await page.getTextContent();
  const pageText=content.items.map(i=>i.str||'').join(' ');
  sources.push({page:n,text:pageText});text+=pageText+'\n';
  if(text.length>12000)throw Error('PDF text exceeds 12000-character limit');
 }
 const pages=doc.numPages;

 if(!text.trim())throw Error('No readable text. Scanned PDFs need OCR, which is not supported');
 parentPort.postMessage({text,pages,sources});
}catch{parentPort.postMessage({error:'PDF could not be read within text-only limits (500 KB, 10 pages, 12000 characters). Encrypted, scanned or malformed PDFs are not supported.'});}
