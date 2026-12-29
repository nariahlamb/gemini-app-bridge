import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {join} from 'node:path';
import fs from 'node:fs';
import {tmpdir} from 'node:os';
import {Queue,hash} from './queue.mjs';
import {execute,intake,roles} from './runtime.mjs';
import {service} from './server.mjs';
const profiles=['one','two','three'].map((id,i)=>({id,enabled:true,port:18530+i,chrome:id,weight:1,caps:['Neon','Hydrogen']}));
const data={host:'dsh',session:'example',workspace:process.cwd(),key:'q1',prompt:'research Gemini models'};
function setup(t){const dir=fs.mkdtempSync(join(tmpdir(),'gmo-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));return dir}
function init(file=':memory:'){const q=new Queue(file);q.profiles=profiles;for(const p of profiles)q.health.set(p.id,true);return q}
test('atomic claim, ten sticky turns, no takeover, new jobs rotate',()=>{
 const q=init();let f=q.submit(data);assert.equal(f,q.submit(data));assert.throws(()=>q.submit({...data,prompt:'changed'}));assert.equal(q.claim(),f);assert.equal(q.claim(),undefined);q.set(f,'completed');
 for(let i=0;i<10;i++){const j=q.submit({...data,key:'turn'+i});assert.equal(q.claim().profileId,'one');q.set(j,'completed')}
 q.health.set('one',false);q.submit({...data,key:'again'});assert.equal(q.claim(),undefined);
 q.submit({...data,host:'agy'});q.submit({...data,session:'b'});assert.equal(q.claim().profileId,'two');assert.equal(q.claim().profileId,'three');q.db.close();
});
test('lost send receipt quarantined, known remote id polls once after restart',async t=>{
 const dir=setup(t),file=join(dir,'state.sqlite');let q=init(file);let j=q.submit(data);q.claim();j.remote={started:Date.now(),id:'local',jobId:'job',signature:hash([roles.analysis+'。\n'+data.prompt,'Neon','gmo-'+hash([j.stickyKey,'default'])])};q.save(j.id,j);
 const b=q.submit({...data,session:'other'});q.claim();b.remote={id:'lost'};q.save(b.id,b);q.db.close();q=init(file);assert.equal(q.records.get(b.id).status,'uncertain');let calls=[];
 const a=q.claim();await execute(q,a,{call:async name=>{calls.push(name);return {job:{status:'completed',jobId:'job',response:{markdown:'yes'}}}}},null,dir);assert.deepEqual(calls,['gemini_poll']);assert.equal(a.status,'completed');q.db.close();
});
test('automatic intake: allowlist, English, same turn dedup, local only',()=>{
 const q=init(),cfg={roots:[fs.realpathSync.native(process.cwd())],mode:'maximize'},x={...data,event:'pre',turn:'one',text:data.prompt};assert.equal(intake(q,x,{...cfg,roots:[]}).notice,'');assert.match(intake(q,x,cfg).notice,/ticket=/);assert.equal(intake(q,x,cfg).notice,'');const turn=[...q.records.values()].find(v=>v.ids);intake(q,{...x,text:'[GMO] research'},cfg);assert.ok([...q.records.values()].includes(turn));intake(q,{...x,text:'仅本地 研究'},cfg);assert.equal(q.jobs().length,1);q.db.close();
});
test('conflict, truncation, quota not marked successful',async t=>{
 const q=init(),dir=setup(t);for(const mode of ['conflict','truncated','quota']){
 const a=q.submit({...data,session:mode,files:mode==='conflict'?['a.js']:[]});q.claim();await execute(q,a,{call:async name=>name==='gemini_ask'?{job:{jobId:'j'}}:{job:{jobId:'j',status:mode==='quota'?'failed':'completed',error:'quota',response:{markdown:'incomplete',truncated:true}}}},async()=>({status:'conflict'}),dir,async()=>{});assert.equal(a.status,mode==='quota'?'quota':'failed')}
 q.db.close();
});
test('loopback service, real redact-check, two host isolation and automatic ticket',async t=>{
 const dir=setup(t);fs.writeFileSync(join(dir,'profiles.json'),JSON.stringify(profiles));fs.writeFileSync(join(dir,'policy.json'),JSON.stringify({roots:[data.workspace]}));
 const s=service(dir,p=>({close(){},async call(name,args){if(name==='gemini_status')return {ok:true,diagnostics:{extensionConnected:true},zeroTabReady:true};if(name==='gemini_ask')return {ok:true,job:{jobId:p.id}};return {job:{status:'completed',jobId:p.id,response:{markdown:'reply '+p.id}}}}}));s.listen(0,'127.0.0.1');await once(s,'listening');const base='http://127.0.0.1:'+s.address().port;
 try{const post=async(path,o)=>{const res=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(o)});return res.json()};const tool=(host,name,args)=>post('/internal/tool',{host,name,args});const [a,b]=await Promise.all(['dsh','agy'].map(host=>tool(host,'gemini_delegate',data)));const id=a.tasks[0].id;assert.notEqual(b.tasks[0].id,id);assert.match((await tool('dsh','gemini_collect',{id})).error,/workspace/);assert.ok((await tool('agy','gemini_collect',{...data,id})).error);
 for(const [host,j] of [['dsh',a],['agy',b]]){let r=await tool(host,'gemini_collect',{...data,id:j.tasks[0].id,waitMs:10000});assert.equal(r.status,'completed',JSON.stringify(r));assert.match(r.result.summary,/reply/)}
 const {notice}=await post('/internal/hook',{...data,event:'pre',text:data.prompt});const [auto,ticket]=notice.match(/[a-f0-9-]{36}/g);assert.ok((await tool('dsh','gemini_collect',{id:auto})).error);assert.equal((await tool('dsh','gemini_collect',{id:auto,ticket,waitMs:10000})).status,'completed');assert.equal((await fetch(base+'/')).status,200);
 }finally{await new Promise(resolve=>s.close(resolve))}
});
import {spawnSync} from 'node:child_process';
import {isEchoText} from './hosts/agy-hooks/hook.mjs';
test('AGY notifications ignored and continued or cancelled stops do not loop',()=>{
 assert.equal(isEchoText('[GMO] review'),true);
 for(const [reason,active] of [['NO_TOOL_CALL',true],['USER_CANCELED',false]]){
 const r=spawnSync(process.execPath,[join(import.meta.dirname,'hosts/agy-hooks/hook.mjs'),'stop'],{input:JSON.stringify({terminationReason:reason,continuationActive:active}),encoding:'utf8'});
 assert.equal(r.status,0);assert.equal(JSON.parse(r.stdout).decision,'stop');
 }
});
test('global policy accepts other roots but obeys local-only and off',()=>{const q=init(),cfg={all:true,mode:'maximize',roots:[]};const x={...data,event:'pre',text:'研究 Gemini'};assert.equal(intake(q,x,{...cfg,mode:'off'}).notice,'');assert.equal(intake(q,{...x,text:'仅本地 研究'},cfg).notice,'');assert.match(intake(q,x,cfg).notice,/ticket=/);q.db.close()});

test('pre-receipt MV3 wakeup retries once on offline or ipc_undelivered and succeeds',async t=>{
 const dir=setup(t);
 for(const mode of ['offline','ipc_undelivered']){
  const q=init();
  try{
   const task=q.submit({...data,session:'wakeup-'+mode});q.claim();
   const calls=[];let askAttempt=0;
   const client={
    async call(name,args,opts){
     calls.push({name,args,opts});
     if(name==='gemini_ask'){
      askAttempt++;
      if(askAttempt===1){
       if(mode==='offline')return {ok:false,offline:true};
       throw Object.assign(new Error('Could not establish connection. Receiving end does not exist.'),{code:'EXTENSION_DISCONNECTED',isConnectionError:true});
      }
      return {ok:true,job:{jobId:'job-'+mode}};
     }
     if(name==='gemini_status')return {ok:true,diagnostics:{extensionConnected:true},zeroTabReady:true};
     return {job:{status:'completed',jobId:'job-'+mode,response:{markdown:'ok '+mode}}};
    }
   };
   await execute(q,task,client,null,dir,async()=>{},{wakeupDelayMs:0});
   assert.equal(task.status,'completed');
   assert.equal(task.result.summary,'ok '+mode);
   assert.deepEqual(calls.map(c=>c.name),['gemini_ask','gemini_status','gemini_ask','gemini_poll']);
   assert.deepEqual(calls[1].args,{ensureOpen:false});
   assert.equal(calls[1].opts?.timeoutMs,8000);
  }finally{q.db.close()}
 }
});

test('post-receipt failure never retries gemini_ask and non-retryable ask errors fail immediately',async t=>{
 const dir=setup(t),q=init();
 try{
  const task=q.submit({...data,session:'post-receipt'});q.claim();
  let askCalls=0,pollCalls=0;
  const client={
   async call(name){
    if(name==='gemini_ask'){askCalls++;return {ok:true,job:{jobId:'job-1'}}}
    pollCalls++;
    throw Object.assign(new Error('Extension disconnected'),{code:'EXTENSION_DISCONNECTED',isConnectionError:true});
   }
  };
  await execute(q,task,client,null,dir,async()=>{},{wakeupDelayMs:0});
  assert.equal(askCalls,1);
  assert.equal(pollCalls,1);
  assert.equal(task.status,'uncertain');

  const task2=q.submit({...data,session:'ask-timeout'});q.claim();
  let ask2=0,status2=0;
  await execute(q,task2,{
   async call(name){
    if(name==='gemini_ask'){ask2++;throw Object.assign(new Error('Bridge tool timeout: gemini_ask'),{code:'TOOL_TIMEOUT',isConnectionError:false})}
    if(name==='gemini_status'){status2++;return {ok:true}}
    throw Error('unexpected');
   }
  },null,dir,async()=>{},{wakeupDelayMs:0});
  assert.equal(ask2,1);
  assert.equal(status2,0);
  assert.equal(task2.status,'uncertain');
 }finally{q.db.close()}
});

test('gemini_poll timeout recovers within consecutive limit and fails after 3 consecutive timeouts',async t=>{
 const dir=setup(t),q=init();
 try{
  const t1=q.submit({...data,session:'poll-recover'});q.claim();
  let poll1=0;
  await execute(q,t1,{
   async call(name){
    if(name==='gemini_ask')return {ok:true,job:{jobId:'j1'}};
    poll1++;
    if(poll1===1)throw Object.assign(new Error('Bridge tool timeout: gemini_poll'),{code:'TOOL_TIMEOUT',isConnectionError:false});
    return {job:{status:'completed',jobId:'j1',response:{markdown:'recovered'}}};
   }
  },null,dir,async()=>{},{wakeupDelayMs:0});
  assert.equal(poll1,2);
  assert.equal(t1.status,'completed');
  assert.equal(t1.result.summary,'recovered');

  const t2=q.submit({...data,session:'poll-exhaust'});q.claim();
  let poll2=0;
  await execute(q,t2,{
   async call(name){
    if(name==='gemini_ask')return {ok:true,job:{jobId:'j2'}};
    poll2++;
    throw Object.assign(new Error('Bridge tool timeout: gemini_poll'),{code:'TOOL_TIMEOUT',isConnectionError:false});
   }
  },null,dir,async()=>{},{wakeupDelayMs:0});
  assert.equal(poll2,3);
  assert.equal(t2.status,'uncertain');
 }finally{q.db.close()}
});

test('server uncertain health decoupling preserves health when probe is online and flips offline when probe fails',async t=>{
 for(const probeOnline of [true,false]){
  const dir=setup(t);
  const single=[{id:'one',enabled:true,port:18540,chrome:'one',weight:1,caps:['Neon']}];
  fs.writeFileSync(join(dir,'profiles.json'),JSON.stringify(single));
  fs.writeFileSync(join(dir,'policy.json'),JSON.stringify({allWorkspaces:true}));
  let statusCalls=0,askCalls=0;
  const s=service(dir,()=>({
   close(){},
   async call(name){
    if(name==='gemini_status'){
     statusCalls++;
     if(statusCalls===1)return {ok:true,diagnostics:{extensionConnected:true},zeroTabReady:true};
     return {ok:probeOnline,diagnostics:{extensionConnected:probeOnline},zeroTabReady:probeOnline};
    }
    if(name==='gemini_ask'){askCalls++;return {ok:true,job:{jobId:'j1'}}}
    throw Object.assign(new Error('Bridge tool timeout: gemini_poll'),{code:'TOOL_TIMEOUT'});
   }
  }),{wakeupRetryDelayMs:0,refreshIntervalMs:60000});
  s.listen(0,'127.0.0.1');await once(s,'listening');
  const base='http://127.0.0.1:'+s.address().port;
  try{
   const post=(path,o)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(o)}).then(r=>r.json());
   const d=await post('/internal/tool',{host:'dsh',name:'gemini_delegate',args:{...data,session:'uncertain-'+probeOnline}});
   const col=await post('/internal/tool',{host:'dsh',name:'gemini_collect',args:{...data,session:'uncertain-'+probeOnline,id:d.tasks[0].id,waitMs:5000}});
   assert.equal(col.status,'uncertain');
   // Wait briefly for .finally async health probe to settle
   await new Promise(r=>setTimeout(r,30));
   const state=await fetch(base+'/api/state').then(r=>r.json());
   assert.equal(state.profiles[0].status,probeOnline?'online':'offline');
   assert.equal(askCalls,1);
   assert.ok(statusCalls>=2);
  }finally{await new Promise(resolve=>s.close(resolve))}
 }
});

test('server refresh performs 1 wakeup re-probe on previously healthy profile and keeps worker open on TOOL_TIMEOUT',async t=>{
 const dir=setup(t);
 const single=[{id:'one',enabled:true,port:18541,chrome:'one',weight:1,caps:['Neon']}];
 fs.writeFileSync(join(dir,'profiles.json'),JSON.stringify(single));
 fs.writeFileSync(join(dir,'policy.json'),JSON.stringify({allWorkspaces:true}));
 let statusCalls=0,closedCount=0,openCount=0;
 const s=service(dir,()=>{
  openCount++;
  return {
   close(){closedCount++},
   async call(name){
    if(name==='gemini_status'){
     statusCalls++;
     if(statusCalls===1)return {ok:true,diagnostics:{extensionConnected:true},zeroTabReady:true};
     if(statusCalls===2)return {ok:false,diagnostics:{extensionConnected:false},zeroTabReady:false};
     if(statusCalls===3)return {ok:true,diagnostics:{extensionConnected:true},zeroTabReady:true};
     throw Object.assign(new Error('Bridge tool timeout: gemini_status'),{code:'TOOL_TIMEOUT',isConnectionError:false});
    }
    return {ok:true};
   }
  };
 },{wakeupRetryDelayMs:0,refreshIntervalMs:40});
 s.listen(0,'127.0.0.1');await once(s,'listening');
 const base='http://127.0.0.1:'+s.address().port;
 try{
  // Wait for 2nd refresh cycle (calls 2 & 3 -> wakeup re-probe succeeds)
  const deadline=Date.now()+2000;
  while(statusCalls<3&&Date.now()<deadline)await new Promise(r=>setTimeout(r,15));
  assert.ok(statusCalls>=3);
  const stateAfterWakeup=await fetch(base+'/api/state').then(r=>r.json());
  assert.equal(stateAfterWakeup.profiles[0].status,'online');
  assert.equal(closedCount,0);
  assert.equal(openCount,1);
  // Wait for 3rd refresh cycle (call 4 -> TOOL_TIMEOUT does not close stdio worker)
  while(statusCalls<4&&Date.now()<deadline)await new Promise(r=>setTimeout(r,15));
  await new Promise(r=>setTimeout(r,20));
  assert.equal(closedCount,0);
  assert.equal(openCount,1);
 }finally{await new Promise(resolve=>s.close(resolve))}
});

