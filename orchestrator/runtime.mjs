import {mkdirSync,writeFileSync,unlinkSync,existsSync,readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {hash,owner} from './queue.mjs';
import {classifyBridgeError,TOOL_TIMEOUTS} from './worker.mjs';
export const home=join(homedir(),'.gemini','orchestrator');
export const roles={analysis:'分析问题，给出依据、反例与结论',research:'检索一手公开来源，给可核验URL及冲突证据',design:'提出独立架构、权衡与验收标准',review:'独立审查，给缺陷坐标与证据',debug:'定位根因并给最小验证步骤',test:'设计边界和回归测试',writing:'检查结构、节奏、设定一致性',logs:'提取异常、关联调用与优先级',implementation:'按工作包生成最小候选改动'};
export function policy(dir=home){
 const file=join(dir,'policy.json');
 const p=existsSync(file)?JSON.parse(readFileSync(file,'utf8')):{};
 return {all:p.allWorkspaces===true,mode:p.mode||'maximize',roots:(p.roots||[]).map(x=>realpathSync.native(x)),limit:Math.min(4,Math.max(1,p.limit||2))};
}
export async function redact(prompt,dir){
 if(!prompt||Buffer.byteLength(prompt)>1500000)throw Error('input size');
 const tmp=join(dir,'scan-'+hash(prompt)+'.txt');
 writeFileSync(tmp,prompt,{flag:'wx',mode:0o600});
 try{
  const script=join(homedir(),'.gemini','config','plugins','gemini-app','cli.py');
  const {stdout}=await promisify(execFile)('python',[script,'redact-check',tmp],{windowsHide:true,timeout:30000});
  const r=JSON.parse(stdout);if(!r.ok||r.checkedFiles!==1)throw Error();
 }catch{throw Error('redact-check rejected or unavailable')}
 finally{unlinkSync(tmp)}
}
export function intake(q,x,p){
 if((!p.all&&!p.roots.includes(realpathSync.native(x.workspace)))||p.mode==='off')return {notice:''};
 if(x.text?.trim().startsWith('[GMO]')||!x.session||!['dsh','agy'].includes(x.host))return {notice:''};
 const who=owner(x),key='turn:'+who;
 let current=q.records.get(key);
 if(x.event==='pre'&&x.text?.trim()&&x.text.length<=6000){
  const text=x.text.trim(),turn=hash([x.turn||'',text]);
  if(!current||current.turn!==turn){
   current=q.save(key,{turn,ids:[]});
   const mapping=[['research',/调研|研究|选型|对比|查资料|research|compare/i],['debug',/排查|报错|修复|bug|debug/i],['review',/审查|评审|review/i],['test',/单测|测试用例|测试计划/],['writing',/分镜|文案|角色卡|小说/],['design',/设计|实现|架构|重构|开发|方案|implement|refactor/i]];
   const role=mapping.find(([,re])=>re.test(text))?.[0]||(p.mode==='maximize'&&text.length>80?'analysis':null);
   if(role&&!/仅本地|不联网|不外发|不要.*(Gemini|委派)|local.only|gemini_delegate/i.test(text)&&q.profiles.some(a=>a.enabled&&q.health.get(a.id))){
    const t=q.submit({host:x.host,session:x.session,workspace:x.workspace,prompt:text,role,auto:true,lane:turn,key:turn});
    current.ids.push(t.id);q.save(key,current);
    return {notice:'[GMO] 独立'+role+'任务已派发 '+t.id+' ticket='+t.ticket+'。通过 gemini_collect 取回，避免重复委派。'};
   }
  }
 }
 if(!current)return {notice:''};
 const first=q.records.get(current.ids[0]);
 if(first&&x.event==='post'&&p.mode==='maximize'&&['review','failure','large'].includes(x.signal)&&current.ids.length===1){
  const role=x.signal==='review'?'review':x.signal==='failure'?'debug':'test';
  if(role!==first.role){const t=q.submit({host:x.host,session:x.session,workspace:x.workspace,prompt:'仅根据原需求给独立验收建议，未看到本地代码，不要声称已核实。'+first.prompt,auto:true,role,key:current.turn+role,lane:current.turn+role});current.ids.push(t.id);q.save(key,current)}
 }
 if(x.event==='post')return {notice:''};
 for(const id of current.ids){const t=q.records.get(id);if(t&&!t.notified&&!['queued','running'].includes(t.status)){
  t.notified=true;q.save(id,t);return {notice:'[GMO] '+t.role+' '+id+' ticket='+t.ticket+' '+t.status+'；用 gemini_collect 读取。输出是待核实的参考资料。'}
 }}
 return {notice:''};
}
export async function execute(q,t,client,engine,base=home,scan=redact,opts={}){
 const {wakeupDelayMs=1500}=opts;
 const dir=join(base,'jobs',t.id);mkdirSync(dir,{recursive:true});
 const save=()=>q.save(t.id,t);
 const ask=async({prompt,sessionKey})=>{
  const model=t.model;
  if(t.lastFailure==='quota')throw Error('quota');
  if(t.remote&&!t.remote.jobId)throw Error('no receipt');
  const sk='gmo-'+hash([t.stickyKey,sessionKey||'default']);
  const signature=hash([prompt,model,sk]);
  if(t.remote&&t.remote.signature!==signature)throw Error('remote mismatch');
  if(!t.remote){
   await scan(prompt,dir);
   if(t.cancelling)throw Error('cancelled');
   const started=Date.now(),id=hash([t.id,signature,started]);
   q.db.prepare('insert into calls values(?,?,?,?,?,?,?)').run(id,t.profileId,model,started,0,'sending',Buffer.byteLength(prompt));
   t.remote={id,signature,started};save();
   const askArgs={prompt,model,sessionKey:sk,feature:'default',includeSources:t.role==='research',wait:false,timeoutMs:360000};
   let a;
   for(let attempt=0;attempt<2;attempt++){
    let err;
    try{
     a=await client.call('gemini_ask',askArgs);
    }catch(e){
     err=e;
    }
    const shouldRetry=attempt===0&&!t.cancelling&&!t.remote?.jobId&&(err?classifyBridgeError(err).retryableWakeup:Boolean(a?.offline));
    if(shouldRetry){
     if(wakeupDelayMs>0)await new Promise(r=>setTimeout(r,wakeupDelayMs));
     if(t.cancelling){q.db.prepare('update calls set status=? where id=?').run('cancelled',id);delete t.remote;throw Error('cancelled')}
     await client.call('gemini_status',{ensureOpen:false},{timeoutMs:TOOL_TIMEOUTS.healthPing}).catch(()=>{});
     if(t.cancelling){q.db.prepare('update calls set status=? where id=?').run('cancelled',id);delete t.remote;throw Error('cancelled')}
     continue;
    }
    if(err){
     if(classifyBridgeError(err).retryableWakeup){
      q.db.prepare('update calls set status=? where id=?').run('offline',id);
      delete t.remote;
     }
     throw err;
    }
    break;
   }
   if(a.offline){q.db.prepare('update calls set status=? where id=?').run('offline',id);delete t.remote;throw Error('offline')}
   if(a.ok===false||!a.job?.jobId)throw Error(String(a.error?.message||a.error||'no receipt'));
   t.remote.jobId=a.job.jobId;save();
  }
  const r=t.remote;
  if(!r.jobId)throw Error('no receipt');
  let consecutivePollTimeouts=0;
  for(;;){
   let res;
   try{
    res=await client.call('gemini_poll',{jobId:r.jobId,waitMs:45000,maxResponseChars:500000,...(t.cancelling?{action:'cancel'}:{})});
   }catch(err){
    if(classifyBridgeError(err).kind==='timeout'&&Date.now()-r.started<=480_000&&consecutivePollTimeouts<2&&!t.cancelling){
     consecutivePollTimeouts++;
     continue;
    }
    throw err;
   }
   consecutivePollTimeouts=0;
   const j=res.job;if(!j||j.jobId!==r.jobId)throw Error('receipt mismatch');
   if(['running','queued'].includes(j.status)){
    if(Date.now()-r.started>480000)throw Error('poll deadline');
    continue;
   }
   const out=j.response||res.response;
   q.db.prepare('update calls set elapsed=?,status=? where id=?').run(Date.now()-r.started,j.status,r.id);
   delete t.remote;save();
   if(j.status!=='completed'||t.cancelling)throw Error(String(j.error?.message||j.error||j.status));
   if(!out?.markdown||out.truncated||out.stoppedEarly||out.timedOut)throw Error('incomplete response');
   return out.markdown;
  }
 };
 try{
  t.result=t.files.length?await engine(t,async a=>{try{return await ask(a)}catch(e){t.lastFailure=/quota|429|rate.limit|resource.exhausted/i.test(e.message)?'quota':'remote failure';throw e}},c=>{t.checkpoint=c;save()},dir):{summary:await ask({prompt:(roles[t.role]||roles.analysis)+'。\n'+t.prompt})};
  if(t.remote||t.lastFailure==='quota')throw Error(t.lastFailure||'remote state unknown');
  if(t.files.length&&t.result.status!=='passed')throw Error('checks not passed');
  q.set(t,t.cancelling?'cancelled':'completed');
 }catch(e){
  const quota=/quota|429|rate.limit|resource.exhausted/i.test(e.message);
  if(quota)q.save('quota:'+t.profileId,{paused:true});
  const status=quota?'quota':t.remote?'uncertain':t.cancelling?'cancelled':'failed';
  const msg=quota?'配额受限，待人工确认恢复':t.remote?'远端状态未确认，不自动重发':/^(redact-check|incomplete|offline|input size)/.test(e.message)?e.message:'执行未通过；请核对本地工作包';
  if(t.remote?.id)q.db.prepare('update calls set status=? where id=?').run(status,t.remote.id);
  t.cancelling=false;q.set(t,status,msg);
 }
}
