import {createServer} from 'node:http';
import {readFileSync,mkdirSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {Queue} from './queue.mjs';
import {home,policy,execute,intake,roles} from './runtime.mjs';
import {loadProfiles} from './profiles.mjs';
import {connect,classifyBridgeError,TOOL_TIMEOUTS} from './worker.mjs';
import {engineer} from './engine.mjs';

export function service(dir=home,open=connect,opts={}){
 const {wakeupRetryDelayMs=500,refreshIntervalMs=15000}=opts;
 const clients=new Map();let q,busy=false,timer,stopped=false;
 const getConfig=()=>policy(dir);
 async function refresh(){
  if(busy||stopped)return;
  busy=true;
  try{
   const list=loadProfiles(join(dir,'profiles.json'));
   const cfg=getConfig();q.limit=cfg.limit;
   for(const [id,c] of clients){
    if(!list.some(p=>p.enabled&&p.id===id&&p.port===c.port&&p.chrome===c.chrome)&&!q.active().some(t=>t.profileId===id)){
      clients.delete(id);q.health.delete(id);await c.worker.close();
    }
   }
   q.profiles=list;
   await Promise.all(list.filter(p=>p.enabled).map(async p=>{
    if(q.active().some(t=>t.profileId===p.id))return;
    const wasHealthy=q.health.get(p.id)===true;
    try{
     if(!clients.has(p.id))clients.set(p.id,{...p,worker:open(p)});
     const client=clients.get(p.id);
     const probe=async()=>{
      const s=await client.worker.call('gemini_status',{ensureOpen:false});
      return {s,online:!!(s?.ok&&s.diagnostics?.extensionConnected&&s.zeroTabReady)};
     };
     let online=false,firstErr;
     try{
      ({online}=await probe());
     }catch(err){
      firstErr=err;
     }
     if(!online&&wasHealthy&&(!firstErr||classifyBridgeError(firstErr).retryableWakeup)){
      if(wakeupRetryDelayMs>0)await new Promise(r=>setTimeout(r,wakeupRetryDelayMs));
      firstErr=undefined;
      ({online}=await probe());
     }else if(firstErr){
      throw firstErr;
     }
     q.health.set(p.id,online);
    }catch(err){
     q.health.set(p.id,false);
     if(classifyBridgeError(err).isConnectionError){
      const c=clients.get(p.id);
      clients.delete(p.id);
      await Promise.resolve(c?.worker.close()).catch(()=>{});
     }
    }
   }));
  }catch{q.health.clear();console.error('configuration unavailable, dispatch paused')}
  finally{busy=false;pump()}
 }
 function pump(){
  if(stopped||busy)return;
  let cfg;try{cfg=getConfig()}catch{return}
  if(cfg.mode==='off')return;
  for(;;){
   const t=q.claim();if(!t)return;
   if(!cfg.all&&!cfg.roots.includes(t.workspace)){q.set(t,'failed','工作区未授权');continue}
   const c=clients.get(t.profileId);
   if(!c){q.set(t,'failed','worker unavailable');continue}
   execute(q,t,c.worker,engineer,dir).catch(()=>q.set(t,'uncertain','运行中断')).finally(async()=>{
    try{
     if(t.status==='uncertain'){
      const live=clients.get(t.profileId);
      if(stopped||!live){
       q.health.set(t.profileId,false);
      }else{
       try{
        const status=await live.worker.call('gemini_status',{ensureOpen:false},{timeoutMs:TOOL_TIMEOUTS.healthPing});
        const healthy=!!(status?.ok&&status.diagnostics?.extensionConnected&&status.zeroTabReady);
        if(!healthy)q.health.set(t.profileId,false);
       }catch{
        q.health.set(t.profileId,false);
       }
      }
     }
    }catch{}
    pump();
   });
  }
 }
 const server=createServer(async(req,res)=>{
  const port=server.address().port;
  function reply(data,status=200,type='application/json'){
   res.writeHead(status,{'content-type':type+'; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'self'; connect-src 'self'; frame-ancestors 'self' http://127.0.0.1:38424",'x-content-type-options':'nosniff'});res.end(type==='application/json'?JSON.stringify(data):data)
  }
  const host='127.0.0.1:'+port;
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host)return reply({},403);
  try{
   const url=req.url;
   if(req.method==='GET'){
    if(url==='/health')return reply({service:'gmo-v1'});
    if(url==='/api/state')return reply(q.state());
    const assets=new Map([['/',['index.html','text/html']],['/app.js',['app.js','text/javascript']],['/styles.css',['styles.css','text/css']]]);
    if(!assets.has(url))return reply({},404);
    const [file,type]=assets.get(url);return reply(readFileSync(join(import.meta.dirname,'dashboard',file)),200,type);
   }
   if(req.method!=='POST'||!req.headers['content-type']?.startsWith('application/json'))return reply({},403);
   let raw='';req.setEncoding('utf8');for await(const s of req){raw+=s;if(raw.length>1000000)throw Error('body too long')}
   const x=JSON.parse(raw),cfg=getConfig();
   if(url==='/api/pause'&&typeof x.paused==='boolean'){q.save('pause',{on:x.paused});pump();return reply(q.state())}
   if(url==='/internal/hook'){const ret=intake(q,x,cfg);pump();return reply(ret)}
   const action=url.match(/^\/api\/tasks\/([0-9a-f-]+)\/(retry|cancel|acknowledge)$/);
   if(action){const t=q.action(q.records.get(action[1]),action[2]);pump();return reply(q.state())}
   if(url!=='/internal/tool'||!['dsh','agy','cli'].includes(x.host))return reply({},404);
   const a=x.args||{};
   if(x.name==='gemini_metrics')return reply(q.state());
   if(x.name==='gemini_policy')return reply({mode:cfg.mode,limit:cfg.limit,roles:Object.keys(roles),authorizedRoots:cfg.all?'all':cfg.roots.length});
   if(x.name==='gemini_delegate'||x.name==='gemini_delegate_batch'){
    const items=x.name==='gemini_delegate'?[a]:a.tasks;
    if(!Array.isArray(items)||!items.length||items.length>20)throw Error('invalid batch');
    const out=[];
    for(const v of items){try{
      if(cfg.mode==='off'||(!cfg.all&&!cfg.roots.includes(realpathSync.native(v.workspace))))throw Error('workspace disabled');
      if(!v.key||typeof v.key!=='string')throw Error('key required');
      const t=q.submit({...v,host:x.host,auto:false,checks:[...new Set(['no-conflict-markers',...(v.checks||[])])]});
      out.push({id:t.id,status:t.status});
    }catch(e){out.push({error:e.message})}}
    pump();return reply({tasks:out});
   }
   const t=q.records.get(a.id);
   if(!a.ticket&&(!a.session||!a.workspace))return reply({error:'provide ticket or workspace and session'},400);
   if(!t||t.kind!=='job'||t.host!==x.host||(t.auto?t.ticket!==a.ticket:!a.session||!a.workspace||t.owner!==owner({...a,host:x.host})))return reply({error:'unknown task'},404);
   if(x.name==='gemini_task_cancel')q.action(t,'cancel');
   else if(!['gemini_collect','gemini_task_status'].includes(x.name))return reply({},404);
   const until=Date.now()+Math.min(Number(a.waitMs)||0,55000);
   while(x.name==='gemini_collect'&&['queued','running'].includes(t.status)&&Date.now()<until&&!res.destroyed)await new Promise(r=>setTimeout(r,250));
   return reply({id:t.id,status:t.status,error:t.error,profileId:t.profileId,result:x.name==='gemini_collect'?t.result:undefined});
  }catch(e){reply({error:'invalid request or transition'},400)}
 });
 server.on('listening',()=>{mkdirSync(dir,{recursive:true});q=new Queue(join(dir,'jobs.sqlite'));refresh();timer=setInterval(refresh,refreshIntervalMs)});
 server.on('close',()=>{stopped=true;clearInterval(timer);for(const c of clients.values())c.worker.close();if(q&&!q.active().length)q.db.close()});
 return server;
}
import {owner} from './queue.mjs';

if(import.meta.main){const s=service();s.on('error',e=>{console.error(e.code);process.exitCode=1});s.listen(17421,'127.0.0.1')}
