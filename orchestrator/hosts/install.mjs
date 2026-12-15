import fs from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
const root=import.meta.dirname;
const read=p=>fs.existsSync(p)?fs.readFileSync(p,'utf8'):null;
const digest=s=>s===null?null:createHash('sha256').update(s).digest('hex');
function replace(path,data){
 if(data===null){if(fs.existsSync(path))fs.unlinkSync(path);return}
 fs.mkdirSync(dirname(path),{recursive:true});const tmp=path+'.'+randomUUID();
 fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});fs.renameSync(tmp,path);
}
const dump=v=>JSON.stringify(v,null,2)+'\n';
export function runInstaller({mode='dry-run',dshDir=join(homedir(),'.dsh','profiles','desktop'),agyDir=join(homedir(),'.gemini','config'),backupDir=join(homedir(),'.gemini','orchestrator','backups')}={}){
 const manifest=join(backupDir,'current.json');
 const plugin=join(dshDir,'node_modules','dsh-gemini-orchestrator');
 const targets=['package.json','index.mjs','cordis.patch.yml'].map(f=>join(plugin,f)).concat(join(dshDir,'cordis.patch.yml'),join(agyDir,'mcp_config.json'),join(agyDir,'hooks.json'));
 if(mode==='rollback'){
  const rows=JSON.parse(read(manifest));
  if(rows.length!==targets.length||rows.some((r,i)=>r.path!==targets[i]||digest(r.before)!==r.base))throw Error('unexpected backup');
  const dsh=rows[3],current=read(dsh.path);
  if(current&&![dsh.after,dsh.base].includes(digest(current))){
   // Match only the exact managed suffix, preserving any unrelated profile edits.
   const header='\n'+read(join(root,'dsh-plugin','cordis.patch.yml'))+'    - id: mcp-gemini_orchestrator\n      name: "@deepseek-ai/dsh-mcp-client"\n      config:';
   const parts=current.split(header);
   if(parts.length===2&&!parts[0].includes('mcp-gemini_orchestrator')){
    try{
     const cfg=JSON.parse(parts[1].replace(/\\\r?\n +/g,''));
     const original=(dsh.before||'')+header+' '+JSON.stringify(cfg)+'\n';
     if(digest(original)===dsh.after){dsh.before=parts[0];dsh.after=digest(current)}
    }catch{/* Unrecognized edits stay protected by the conflict check. */}
   }
  }
  const conflict=rows.filter(r=>![r.after,r.base].includes(digest(read(r.path))));
  if(conflict.length)return {rolledBack:false,conflicts:conflict.map(r=>r.path)};
  for(const r of rows.reverse())if(digest(read(r.path))===r.after)replace(r.path,r.before);
  fs.renameSync(manifest,join(backupDir,'restored-'+randomUUID()+'.json'));return {rolledBack:true};
 }
 const before=targets.map(read),mcp=JSON.parse(before[4]||'{}'),hooks=JSON.parse(before[5]||'{}');
 const script=resolve(root,'..','mcp.mjs'),hook=join(root,'agy-hooks','hook.mjs');
 const entry={command:process.execPath,args:[script,'agy']};
 mcp.mcpServers??={};
 if(mcp.mcpServers.gemini_orchestrator||hooks['gemini-orchestrator']||before[3]?.includes('mcp-gemini_orchestrator')||before.slice(0,3).some(x=>x!==null))throw Error('existing integration, rollback first');
 mcp.mcpServers.gemini_orchestrator=entry;
 const spec=JSON.parse(read(join(root,'agy-hooks','hooks.json')),(k,v)=>k==='command'?'"'+process.execPath+'" "'+hook+'" '+v.slice(1):v);
 Object.assign(hooks,spec);
 const yaml=(before[3]||'')+'\n'+read(join(root,'dsh-plugin','cordis.patch.yml'))+'    - id: mcp-gemini_orchestrator\n      name: "@deepseek-ai/dsh-mcp-client"\n      config: '+JSON.stringify({...entry,args:[script,'dsh'],serverName:'gemini_orchestrator',transport:'stdio',startupTimeoutMs:15000,toolCallTimeoutMs:90000,failOnStartupError:false})+'\n';
 const data=['package.json','index.mjs','cordis.patch.yml'].map(f=>read(join(root,'dsh-plugin',f))).concat(yaml,dump(mcp),dump(hooks));
 if(mode==='dry-run')return {applied:false,targets};
 if(mode!=='apply'||fs.existsSync(manifest)||!fs.existsSync(script))throw Error('invalid mode or existing backup');
 const rows=targets.map((path,i)=>({path,before:before[i],base:digest(before[i]),after:digest(data[i])}));
 replace(manifest,dump(rows));
 try{for(const [i,r] of rows.entries()){
  if(digest(read(r.path))!==r.base)throw Error('concurrent edit');replace(r.path,data[i]);
  if(digest(read(r.path))!==r.after)throw Error('write mismatch');
 }}catch(e){for(const r of [...rows].reverse())if(digest(read(r.path))===r.after)replace(r.path,r.before);throw e}
 return {applied:true,targets};
}
if(import.meta.main){const mode=process.argv[2]?.replace('--mode=','')||'dry-run';const result=runInstaller({mode});console.log(result);if(result.rolledBack===false)process.exitCode=1}
