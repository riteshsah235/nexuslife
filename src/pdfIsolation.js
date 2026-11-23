import{fileURLToPath}from'node:url';
// Trusted fixed executable and allowlist; never derive flags from PDF content.
export function pdfProcessOptions(){const worker=fileURLToPath(new URL('./pdfProcess.js',import.meta.url)),modules=fileURLToPath(new URL('../node_modules/',import.meta.url));return{executable:process.execPath,args:['--max-old-space-size=64','--experimental-permission','--allow-fs-read='+worker,'--allow-fs-read='+modules,worker],options:{env:{},cwd:modules,stdio:['pipe','pipe','pipe']}};}
