import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {once} from 'node:events';
import assert from 'node:assert/strict';
const base='http://127.0.0.1:17421';
const state=await (await fetch(base+'/api/state')).json();
console.log('pool',state.profiles.map(p=>p.id+':'+p.status).join(' '));
if(state.paused||!state.profiles.some(p=>p.status==='online'))throw Error('pool unavailable');
const dir=fs.mkdtempSync(join(tmpdir(),'gmo-accept-'));
const files=['alpha.json','beta.json'];
const originals=files.map((name,i)=>({name,version:1,marker:randomUUID(),count:i+11}));
for(const [i,name] of files.entries())fs.writeFileSync(join(dir,name),JSON.stringify(originals[i]));
const child=spawn(process.execPath,[join(import.meta.dirname,'mcp.mjs'),'dsh'],{stdio:['pipe','pipe','inherit'],windowsHide:true});
const replies=createInterface({input:child.stdout});let id=0;
async function rpc(method,params){const reply=once(replies,'line',{signal:AbortSignal.timeout(75000)});child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,params,id:++id})+'\n');const m=JSON.parse((await reply)[0]);assert.equal(m.id,id);if(m.error)throw Error(m.error.message);return m.result}
async function tool(name,args){const r=await rpc('tools/call',{name,arguments:args});return JSON.parse(r.content[0].text)}
try{
 await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'gmo-live',version:'1'}});
 child.stdin.write(JSON.stringify({jsonrpc:'2.0',method:'notifications/initialized'})+'\n');
 const ref={workspace:dir,session:'live-'+randomUUID()};
 const submitted=await tool('gemini_delegate',{...ref,key:'json-roundtrip-v1',role:'implementation',prompt:'Change only the integer version from 1 to 2 in BOTH listed JSON files. Preserve every other key and value including the distinct markers. Return both complete files in the one final JSON patch package. No markdown.',files,writeScope:files,checks:['json-parse']});
 const task=submitted.tasks?.[0];if(!task?.id)throw Error(JSON.stringify(submitted));
 console.log('submitted',task.id,dir);let r;
 for(let attempt=0;attempt<5;attempt++){r=await tool('gemini_collect',{...ref,id:task.id,waitMs:52000});if(!['running','queued'].includes(r.status))break}
 console.log(JSON.stringify({status:r.status,profile:r.profileId,err:r.error,engine:r.result?.status,code:r.result?.error?.code,coverage:r.result?.coverage,report:r.result?.artifacts?.report}).slice(0,1200));
 assert.equal(r.status,'completed');assert.equal(r.result.status,'passed');assert.equal(r.result.candidatePaths.length,2);
 for(const [i,name] of files.entries()){
  assert.equal(fs.readFileSync(join(dir,name),'utf8'),JSON.stringify(originals[i]));
  assert.deepEqual(JSON.parse(fs.readFileSync(join(r.result.artifacts.directory,name),'utf8')),{...originals[i],version:2});
 }
 console.log('PASS: 2/2 candidate contents exact, both source files byte-identical');
}finally{child.stdin.end();replies.close()}
