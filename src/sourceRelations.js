// Request-local inferred relationships for source review. No saved facts,
// preferences, authority, graph traversal execution or model calls.
const STOP=new Set('about after again also before being below between could email every first from further have into message more most other please project report should source subject synthetic than that their them then there these they this those through under until update very what when where which while will with would your yours'.split(' '));
function tokens(text){const found=new Map();for(const m of text.matchAll(/[\p{L}][\p{L}\p{N}]{4,}/gu)){const term=m[0].toLowerCase();if(!STOP.has(term)&&!found.has(term))found.set(term,{start:m.index,end:m.index+m[0].length,text:m[0]});if(found.size>=120)break;}return found;}
export function sourceRelations({sources=[],contexts=[]}){
 if(sources.length>16)throw Error('Relation source limit');
 const safe=sources.filter(s=>typeof s.id==='string'&&typeof s.excerpt==='string').map(s=>({id:s.id,kind:s.kind,text:s.excerpt})),terms=safe.map(s=>tokens(s.text)),df=new Map();for(const t of terms)for(const word of t.keys())df.set(word,(df.get(word)||0)+1);
 const edges=[];
 for(let i=0;i<safe.length;i++)for(let j=i+1;j<safe.length;j++){
  if(edges.length>=20)break;
  const shared=[...terms[i].keys()].filter(t=>terms[j].has(t)&&(df.get(t)||0)<=4).slice(0,4);if(shared.length<2)continue;
  edges.push({from:safe[i].id,to:safe[j].id,type:'shared-source-words',inferred:true,unconfirmed:true,evidence:shared.map(t=>({left:{...terms[i].get(t)},right:{...terms[j].get(t)}})),note:'Repeated words suggest related reading, not the same project, event, decision or deadline.'});
 }
 for(const c of contexts.filter(c=>c.status==='active'&&Array.isArray(c.sourceIds)))for(const id of c.sourceIds){if(edges.length>=20)break;if(safe.some(s=>s.id===c.id)&&safe.some(s=>s.id===id))edges.push({from:c.id,to:id,type:'owner-added-reference',inferred:false,unconfirmed:true,note:'Explicit owner reference, not verified source agreement or a grant.'});}
 return{version:1,nodes:safe.map(({id,kind})=>({id,kind})),edges,limits:{sources:16,edges:20},note:'Request-local source relationship hints. Inferred edges require at least two repeated non-common words in displayed excerpts. Positions refer to those excerpts, not full originals. Owner-added references are shown separately. Not a saved knowledge graph, semantic fact, merged identity, decision, deadline, dependency, task or permission. Ignore an irrelevant edge; change source/query or edit owner records to change the next view. No model, persistence or external reads.'};
}
