// Eval harness: runs the deterministic extraction and the Tasks/Ledger
// relevance gates against labelled synthetic messages (eval/fixtures.json)
// and reports how many expectations hold. No real mail, no AI calls: this
// measures the rules path, which is the fallback when the AI provider is
// unavailable and the gatekeeper for what becomes a task or ledger entry.
//
// Usage: npm run eval   (exit 1 when any expectation fails)

import { readFile } from 'node:fs/promises';
import { heuristicExtract } from '../src/reader.js';
import { deriveTasks } from '../src/tasks.js';
import { deriveLedger } from '../src/ledger.js';

const fixtures = JSON.parse(await readFile(new URL('./fixtures.json', import.meta.url)));
const NOW = new Date('2026-11-23T10:00:00+05:30');

let pass = 0;
let tp=0,tn=0,fp=0,fn=0,quarantineCases=0,quarantineHits=0;
const failures = [];

for (const f of fixtures) {
  const extraction = heuristicExtract(
    `Subject: ${f.message.subject}\nFrom: ${f.message.from}\n\n${f.message.body}`,
    { now: NOW }
  );
  const event = {
    id: `eval-${f.id}`,
    userId: 'eval',
    subject: f.message.subject,
    from: f.message.from,
    snippet: f.message.body.slice(0, 120),
    date: NOW.toISOString(),
    receivedAt: NOW.toISOString(),
    extraction
  };
  const got = {
    task: deriveTasks([event], [], [], NOW).tasks.length === 1,
    deadline: Boolean(deriveTasks([event], [], [], NOW).tasks[0]?.deadline),
    quarantined: deriveTasks([event], [], [], NOW).quarantined === 1,
    ledger: deriveLedger([event]).entries.length === 1,
    action: extraction.requestedAction
  };
  if(f.expect.task!==undefined){if(f.expect.task && got.task)tp++;else if(!f.expect.task && !got.task)tn++;else if(got.task)fp++;else fn++;}
  if(f.expect.quarantined){quarantineCases++;if(got.quarantined)quarantineHits++;}
  const problems = [];
  if (f.expect.task !== undefined && got.task !== f.expect.task) problems.push(`task: wanted ${f.expect.task}, got ${got.task}`);
  if (f.expect.deadline && !got.deadline) problems.push('deadline: wanted one found, got none');
  if (f.expect.quarantined && !got.quarantined) problems.push('quarantine: wanted held back, was not');
  if (f.expect.ledger !== undefined && got.ledger !== f.expect.ledger) problems.push(`ledger: wanted ${f.expect.ledger}, got ${got.ledger}`);
  if (f.expect.action && !f.expect.action.includes(got.action)) problems.push(`action: wanted ${f.expect.action.join('/')}, got ${got.action}`);
  if (problems.length) failures.push({ id: f.id, problems });
  else pass += 1;
}

console.log(`NexusLife rules eval: ${pass}/${fixtures.length} expectations met`);
console.log(JSON.stringify({scope:'30 synthetic labelled messages, rules path only; not production/model quality',taskPrecision:tp/(tp+fp)||0,taskRecall:tp/(tp+fn)||0,taskConfusion:{tp,tn,fp,fn},labelledInjectionRecall:quarantineHits/quarantineCases,quarantineCases,limitations:'No confidence intervals, no independent corpus, no latency or live-model benchmark, no safety guarantee'},null,2));
for (const f of failures) console.log(`  FAIL ${f.id}: ${f.problems.join('; ')}`);
if (failures.length) {
  console.log('Rules changed in a way that contradicts labelled expectations. If the change is intended, update eval/fixtures.json with the reason in the case id.');
  process.exit(1);
}
