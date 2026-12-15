import fs from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {loadProfiles} from '../profiles.mjs';
import {profilePaths} from '../worker.mjs';
const read=f=>fs.readFileSync(f,'utf8');
function replace(f,before,after){
 const tmp=f+'.'+randomUUID();
 fs.writeFileSync(tmp,after,{flag:'wx',mode:0o600});
 if(read(f)!==before)throw Error('concurrent edit: '+f);
 fs.renameSync(tmp,f);
}
export function change(mode,root=homedir()){
 const paths=[join(root,'.dsh/profiles/desktop/cordis.patch.yml'),join(root,'.gemini/config/plugins/gemini-app/mcp_config.json')];
 const home=join(root,'.gemini/orchestrator');
 const backup=join(home,'backups/direct.json');
 const sources=paths.map(read);
 let entries;
 if(mode==='rollback'){
  entries=JSON.parse(read(backup));
 }else{
  if(mode!=='apply'||fs.existsSync(backup))throw Error('expected apply or rollback; check existing backup');
  const p=loadProfiles(join(home,'profiles.json')).find(p=>p.id==='pro-1'&&p.enabled&&p.port===17331);
  if(!p)throw Error('pro-1 not enabled');
  const {config,session,cleanup}=profilePaths(p,home);
  const env={GEMINI_EXTENSION_PORT:String(p.port),GEMINI_BRIDGE_CONFIG_PATH:config,GEMINI_SESSIONS_PATH:session,GEMINI_CLEANUP_QUEUE_PATH:cleanup};
  const yam='          GEMINI_EXTENSION_PORT: "17321"', agy='        "GEMINI_EXTENSION_PORT": "17321"';
  const block=sources[0].split('    - id: mcp-gemini_app_bridge')[1]?.split('        startupTimeoutMs:')[0];
  if(!block?.includes(yam)||JSON.parse(sources[1]).mcpServers.bridge.env.GEMINI_EXTENSION_PORT!=='17321')throw Error('unexpected bridge');
  entries=[yam,agy].map((old,i)=>({old,next:Object.entries(env).map(([k,v])=>(i?'        '+JSON.stringify(k):'          '+k)+': '+JSON.stringify(v)).join((i?',':'')+(sources[i].includes('\r\n')?'\r\n':'\n'))}));
 }
 const target=paths.map((f,i)=>{
  const {old,next}=entries[i];let [from,to]=mode==='rollback'?[next,old]:[old,next];
  if(i===0&&mode==='rollback'&&!sources[i].includes(from)){
   // DSH may wrap long double-quoted YAML paths with escaped newlines.
   const blocks=sources[i].match(/^          GEMINI_EXTENSION_PORT: "17331"\r?\n(?:          GEMINI_[A-Z_]+: "(?:[^"\r\n]|\\\r?\n +)*"(?:\r?\n|$)){3}/gm)||[];
   const raw=blocks[0]?.trimEnd();
   if(blocks.length===1&&raw.replace(/\\\r?\n +/g,'')===next)from=raw;
  }
  if(sources[i].split(from).length!==2)throw Error('ambiguous or modified: '+f);
  return sources[i].replace(from,()=>to);
 });
 JSON.parse(target[1]);
 if(mode==='apply')fs.writeFileSync(backup,JSON.stringify(entries),{flag:'wx',mode:0o600});
 try{for(let i=0;i<2;i++)replace(paths[i],sources[i],target[i]);
  if(paths.some((f,i)=>read(f)!==target[i]))throw Error('verification failed');
 }catch(e){for(let i=1;i>=0;i--)if(read(paths[i])===target[i])replace(paths[i],target[i],sources[i]);throw e}
 if(mode==='rollback')fs.renameSync(backup,backup+'.restored-'+randomUUID());
 return {mode,port:JSON.parse(target[1]).mcpServers.bridge.env.GEMINI_EXTENSION_PORT,hosts:2};
}
if(import.meta.main)console.log(change(process.argv[2]));
