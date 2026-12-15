import {DatabaseSync} from 'node:sqlite';
import {createHash, randomUUID} from 'node:crypto';
import {realpathSync} from 'node:fs';
export const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
export const iso = () => new Date().toISOString();
const terminal = new Set(['completed','failed','cancelled','uncertain','quota']);
export const owner = ({host,workspace,session}) => hash([host,realpathSync.native(workspace),session]);
export class Queue {
  constructor(file) {
    this.db=new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; CREATE TABLE IF NOT EXISTS records(k TEXT PRIMARY KEY,v TEXT NOT NULL); CREATE TABLE IF NOT EXISTS calls(id TEXT PRIMARY KEY,profile TEXT,model TEXT,started INTEGER,elapsed INTEGER,status TEXT,bytes INTEGER)');
    this.records=new Map(this.db.prepare('select * from records').all().map(r=>[r.k,JSON.parse(r.v)]));
    this.health=new Map(); this.profiles=[];
    for(const t of this.jobs()) if(t.status==='running') {
      if(t.remote?.jobId) this.set(t,'queued');
      else this.set(t,'uncertain','重启时执行中；核对远端和候选产物后再继续');
    }
  }
  save(k,v) {
    this.db.prepare('insert or replace into records values(?,?)').run(k,JSON.stringify(v));
    this.records.set(k,v); return v;
  }
  jobs(){return [...this.records.values()].filter(x=>x.kind==='job')}
  set(t,status,error='') {
    Object.assign(t,{updatedAt:iso(),status,error});
    if(terminal.has(status)) t.durationMs=Date.now()-t.start;
    return this.save(t.id,t);
  }
  submit(input){
    const {host,session,workspace,prompt,files=[],writeScope=[],model='Neon',checks=[],lane='default',key,profile,role='analysis',caps=[],auto=false}=input;
    if(!['agy','dsh','cli'].includes(host)||![session,workspace,prompt,lane,role].every(s=>typeof s==='string'&&s.trim())||prompt.length>50000||!['Neon','Hydrogen'].includes(model))throw Error('invalid task');
    for(const a of [files,writeScope,checks,caps])if(!Array.isArray(a)||!a.every(x=>typeof x==='string'&&x))throw Error('invalid array');
    if(writeScope.length&&!files.length)throw Error('files required');
    const who=owner(input), stickyKey=hash([who,lane]);
    const fingerprint=hash([who,lane,key||randomUUID()]);
    const spec={host,workspace:realpathSync.native(workspace),prompt,files,writeScope,checks,model,profile,role,caps,auto};
    const signature=hash(spec),known=this.jobs().find(t=>t.fingerprint===fingerprint);
    if(known){if(signature!==known.signature)throw Error('idempotency key conflict');return known}
    const id=randomUUID();
    return this.set({...spec,signature,fingerprint,stickyKey,owner:who,kind:'job',id,ticket:randomUUID(),start:Date.now(),retries:0},'queued');
  }
  load(p,ms=18000000){return this.db.prepare('select count(*) n from calls where profile=? and started>=?').get(p,Date.now()-ms).n}
  active(){return this.jobs().filter(t=>t.status==='running')}
  select(t){
    const busy=this.active(); if(busy.length>=this.limit||busy.some(b=>b.stickyKey===t.stickyKey))return;
    const bind=this.records.get('bind:'+t.stickyKey);
    if(t.profile && bind && t.profile!==bind.profileId)throw Error('sticky profile conflict');
    const pin=t.profileId||bind?.profileId||t.profile;
    const list=this.profiles, index=this.records.get('cursor')?.i||0;
    let best,score=Infinity;
    for(let i=0;i<list.length;i++){
      const p=list[(index+i)%list.length];
      if(pin&&p.id!==pin||!p.enabled||!this.health.get(p.id)||busy.some(b=>b.profileId===p.id))continue;
      if(!t.remote&&this.records.get('quota:'+p.id)?.paused)continue;
      if(![t.model,...t.caps].every(c=>p.caps.includes(c)))continue;
      const cost=(this.load(p.id)+0.25*this.load(p.id,604800000)+1)/p.weight;
      if(cost<score){best=p;score=cost}
    }
    return best;
  }
  claim(){
    if(this.records.get('pause')?.on)return;
    this.limit=this.limit||2;
    const blocked=new Set();
    for(const t of this.jobs()){
      if(['quota','uncertain'].includes(t.status))blocked.add(t.stickyKey);
      if(t.status!=='queued'||blocked.has(t.stickyKey))continue;
      blocked.add(t.stickyKey);
      let p;try{p=this.select(t)}catch(e){this.set(t,'failed',e.message);continue}
      if(!p)continue;
      const k='bind:'+t.stickyKey,b=this.records.get(k);
      this.save(k,{kind:'binding',key:t.stickyKey,profileId:p.id,hits:(b?.hits||0)+1});
      if(!b)this.save('cursor',{i:(this.profiles.indexOf(p)+1)%this.profiles.length});
      t.profileId=p.id; this.set(t,'running');return t;
    }
  }
  action(t,action){
    if(!t||t.kind!=='job')throw Error('unknown task');
    if(action==='cancel' && ['queued','running'].includes(t.status)){
      if(t.status==='running'||t.remote){t.cancelling=true;return this.save(t.id,t)}
      return this.set(t,'cancelled');
    }
    if(action==='retry'&&['failed','cancelled'].includes(t.status)&&!t.remote){t.retries++;delete t.lastFailure;delete t.result;t.start=Date.now();return this.set(t,'queued')}
    if(action==='acknowledge'&&['uncertain','quota'].includes(t.status)){
      if(t.status==='quota')this.save('quota:'+t.profileId,{paused:false});
      delete t.remote; delete t.lastFailure; t.cancelling=false;return this.set(t,'failed','已人工核对，请按需重试');
    }
    throw Error('transition not allowed');
  }
  state(){
    const jobs=this.jobs().reverse(),done=jobs.filter(t=>terminal.has(t.status));
    const ms=done.map(t=>t.durationMs).sort((a,b)=>a-b);
    return {generatedAt:iso(),paused:!!this.records.get('pause')?.on,
      tasks:jobs.slice(0,200).map(({id,role,host,status,profileId,stickyKey,durationMs,retries,updatedAt,error})=>({id,name:host+' · '+role,status,profileId,stickyKey:stickyKey.slice(0,12),durationMs,retries,updatedAt,error})),
      profiles:this.profiles.map(p=>({id:p.id,name:p.id,weight:p.weight,status:!p.enabled?'paused':this.records.get('quota:'+p.id)?.paused?'cooldown':this.health.get(p.id)?'online':'offline',activeTasks:this.active().filter(t=>t.profileId===p.id).length,concurrency:1,endpoint:'localhost:'+p.port,tags:[...p.caps,'5h: '+this.load(p.id),'7d: '+this.load(p.id,604800000),'官方余量未知']})),
      stickiness:[...this.records.values()].filter(b=>b.kind==='binding').map(b=>({...b,key:b.key.slice(0,12)})),
      faults:jobs.filter(t=>t.error).slice(0,30).map(t=>({id:t.id,target:t.profileId,code:t.status,message:t.error,since:t.updatedAt})),
      metrics:{requestsPerMin:this.db.prepare('select count(*) n from calls where started>?').get(Date.now()-60000).n,queueDepth:jobs.filter(t=>t.status==='queued').length,successRate:done.filter(t=>t.status==='completed').length/(done.length||1),retryRate:jobs.filter(t=>t.retries).length/(jobs.length||1),p50LatencyMs:ms[Math.floor(ms.length*.5)]||0,p95LatencyMs:ms[Math.floor(ms.length*.95)]||0}};
  }
}
