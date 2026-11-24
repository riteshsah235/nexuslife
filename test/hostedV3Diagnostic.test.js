import test from'node:test';import assert from'node:assert/strict';import{PGlite}from'@electric-sql/pglite';import{PgStore}from'../src/pgStore.js';import{hostedV3Diagnostic,DiagnosticStore}from'../src/hostedV3Diagnostic.js';
test('fixed diagnostic isolates names, rejects foreign owners, resumes across requests and cleans only exact marker',async()=>{const db=new PGlite();try{const raw=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));await raw.ensureSchema();await raw.insert('events',{id:'real',userId:'real',bodyText:'must not read or change'});await raw.insert('audit',{id:'real-audit',userId:'real'});const scoped=new DiagnosticStore(raw);await assert.rejects(scoped.all('sessions'),/denied/);await assert.rejects(scoped.insert('events',{id:'foreign',userId:'real'}),/denied/);const first=await hostedV3Diagnostic(raw);assert.equal(first.phase,'partial');assert.equal(first.pausePreservedAttempts,true);assert.equal(first.cards,0);const second=await hostedV3Diagnostic(raw);assert.equal(second.phase,'complete');assert.equal(second.cards,1);assert.equal(second.actions,0);assert.equal(second.version,3);assert.equal(second.replyOmittedCalendar,true);assert.equal(second.audit.ok,true);const clean=await hostedV3Diagnostic(raw);assert.equal(clean.phase,'cleaned');assert.equal(clean.remaining,0);assert.deepEqual(await raw.get('events','real'),{id:'real',userId:'real',bodyText:'must not read or change'});assert.equal((await raw.all('audit')).length,1);}finally{await db.close();}});
test('unexpected phase failure rolls back synthetic payload and permits clean retry',async()=>{
 const db=new PGlite();try{
  const raw=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));await raw.ensureSchema();
  await raw.insert('events',{id:'real',userId:'real',bodyText:'untouched'});
  let fail=true;
  // Propagate the fault through nested facade transactions without changing
  // the actual PostgreSQL transaction boundary. Preserve ordinary reads too,
  // so this regression exercises the old non-transactional implementation.
  const wrap=target=>new Proxy(target,{get(store,key){
   if(key==='mutate')return work=>store.mutate(tx=>work(wrap(tx)));
   if(key==='insert')return async(name,doc)=>{if(fail&&name.endsWith(':meta')){fail=false;throw Error('Injected metadata failure');}return store.insert(name,doc);};
   const value=store[key];return typeof value==='function'?value.bind(store):value;
  }});
  const faulty=wrap(raw);
  await assert.rejects(hostedV3Diagnostic(faulty),/Injected metadata failure/);
  const rows=await db.query("SELECT count(*)::int AS count FROM documents WHERE collection LIKE 'diagnostic-v3-%'");assert.equal(rows.rows[0].count,0);
  assert.equal((await raw.get('events','real')).bodyText,'untouched');
  assert.equal((await hostedV3Diagnostic(raw)).phase,'partial');
  assert.equal((await hostedV3Diagnostic(raw)).phase,'complete');
  assert.equal((await hostedV3Diagnostic(raw)).remaining,0);
 }finally{await db.close();}
});
test('concurrent fixed diagnostic requests serialize phases and remain retry-safe',async()=>{
 const db=new PGlite();try{
  const raw=new PgStore((q,p)=>db.query(q,p),f=>db.transaction(tx=>f((q,p)=>tx.query(q,p))));await raw.ensureSchema();
  const results=await Promise.all([hostedV3Diagnostic(raw),hostedV3Diagnostic(raw)]);
  assert.deepEqual(results.map(r=>r.phase).sort(),['complete','partial']);
  const cleaned=await hostedV3Diagnostic(raw);assert.equal(cleaned.remaining,0);
  assert.equal((await hostedV3Diagnostic(raw)).phase,'cleaned');
 }finally{await db.close();}
});
