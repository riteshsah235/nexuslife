// Local/CI heuristic scan of tracked text. Reports path/category/line, never
// matched values. No network, environment reads, history or ignored-file scan.
import{execFileSync}from'node:child_process';import fs from'node:fs';import path from'node:path';import{fileURLToPath}from'node:url';
const patterns=[
 ['private-key',/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g],
 ['github-token',/\b(?:github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{30,})\b/g],
 ['groq-token',/\bgsk_[A-Za-z0-9]{30,}\b/g],
 ['cloud-access-id',/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g],
 ['google-oauth-secret',/\bGOCSPX-[A-Za-z0-9_-]{20,}\b/g],
 ['database-credential',/postgres(?:ql)?:\/\/[^\s/:]+:[^\s@]{8,}@[^\s]+/g],
 ['jwt-like-token',/\beyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\b/g]
];
export function scanText(text){const findings=[];for(const[category,re]of patterns){re.lastIndex=0;for(const m of text.matchAll(re))findings.push({category,line:text.slice(0,m.index).split('\n').length});}return findings;}
export function scanTracked(root=process.cwd()){
 const names=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean),findings=[],skipped=[];
 for(const name of names){const full=path.resolve(root,name);if(!full.startsWith(path.resolve(root)+path.sep))throw Error('Tracked path outside root');const st=fs.lstatSync(full);if(!st.isFile()){skipped.push({path:name,reason:'not regular file'});continue;}if(st.size>2000000){skipped.push({path:name,reason:'over 2 MB'});continue;}const bytes=fs.readFileSync(full);if(bytes.includes(0)){skipped.push({path:name,reason:'binary'});continue;}for(const f of scanText(bytes.toString('utf8')))findings.push({path:name,...f});}
 return{tracked:names.length,findings,skipped,note:'Heuristic current tracked-text scan only. Does not scan git history, dependencies, environment, vault, untracked/ignored files or guarantee absence of secrets. Known public application identifiers are not persistent secrets.'};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){const r=scanTracked();console.log(JSON.stringify(r,null,2));process.exitCode=r.findings.length?1:0;}
