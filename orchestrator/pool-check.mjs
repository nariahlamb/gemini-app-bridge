import {randomBytes} from 'node:crypto';
import {loadProfiles} from './profiles.mjs';
import {connect} from './worker.mjs';
const args=process.argv.slice(2), ids=args.filter(x=>!x.startsWith('--'));
const profiles=loadProfiles().filter(p=>!ids.length||ids.includes(p.id));
if(!profiles.length||ids.some(id=>!profiles.some(p=>p.id===id)))throw Error('unknown profile');
async function check(p){
 const client=connect({...p,enabled:true}); const out={id:p.id,port:p.port};
 try{
  const s=await client.call('gemini_status',{ensureOpen:false});out.ready=!!(s.ok&&s.zeroTabReady&&s.diagnostics?.extensionConnected);
  if(!out.ready||!args.includes('--live'))return;
  const marker='GMO-'+randomBytes(5).toString('hex');
  const a=await client.call('gemini_ask',{model:'Neon',feature:'default',prompt:'Connection test. Return exactly this plain text without punctuation or formatting: '+marker,wait:false,timeoutMs:120000});
  if(!a.job?.jobId){out.issue=a.offline?'offline':'no-receipt';return}
  out.jobId=a.job.jobId;
  for(let i=0;i<4;i++){
   const b=await client.call('gemini_poll',{jobId:out.jobId,waitMs:50000});const j=b.job;
   if(!j||j.jobId!==out.jobId){out.issue='receipt-mismatch';return}
   out.status=j.status;
   if(['running','queued'].includes(j.status))continue;
   const response=j.response||b.response;
   out.matched=j.status==='completed'&&response?.markdown?.trim()===marker&&!response.truncated&&!response.timedOut&&!response.stoppedEarly;
   out.elapsed=j.durationMs;return;
  }
 }catch(e){out.issue=e.code||'transport-error'}finally{await client.close();console.log(JSON.stringify(out))}
}
for(let i=0;i<profiles.length;i+=2)await Promise.all(profiles.slice(i,i+2).map(check));
