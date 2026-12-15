import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {change} from '../direct.mjs';
test('direct route isolates paths; guarded rollback preserves external changes',()=>{
 const root=fs.mkdtempSync(join(tmpdir(),'gmo-direct-'));
 const put=(f,s)=>{fs.mkdirSync(dirname(f),{recursive:true});fs.writeFileSync(f,s)};
 const d=join(root,'.dsh/profiles/desktop/cordis.patch.yml'),a=join(root,'.gemini/config/plugins/gemini-app/mcp_config.json');
 const yaml='    - id: mcp-gemini_app_bridge\r\n          GEMINI_EXTENSION_PORT: "17321"\r\n';
 const agy=JSON.stringify({mcpServers:{bridge:{env:{GEMINI_EXTENSION_PORT:'17321'}}}},null,2);
 try{put(d,yaml);put(a,agy);put(join(root,'.gemini/orchestrator/profiles.json'),JSON.stringify([{id:'pro-1',chrome:'Default',weight:1,caps:[],enabled:true,port:17331}]));fs.mkdirSync(join(root,'.gemini/orchestrator/backups'));
 assert.equal(change('apply',root).port,'17331');const after=fs.readFileSync(a,'utf8');assert.match(after,/bridge-pro-1/);
 put(a,after.replace('17331','17332'));assert.throws(()=>change('rollback',root),/modified/);put(a,after);fs.appendFileSync(d,'# other');
 const wrapped=fs.readFileSync(d,'utf8').replace('bridge-pro-1','bridge-'+String.fromCharCode(92,13,10)+'            pro-1');
 put(d,wrapped.replace('pro-1','pro-2'));assert.throws(()=>change('rollback',root),/modified/);
 put(d,wrapped);
 assert.equal(change('rollback',root).port,'17321');assert.equal(fs.readFileSync(d,'utf8'),yaml+'# other');assert.equal(fs.readFileSync(a,'utf8'),agy);
 }finally{fs.rmSync(root,{recursive:true,force:true})}
});

test('two-step on-disk rollback after desktop YAML wrapping preserves unrelated settings',async t=>{
 const {runInstaller}=await import('../install.mjs');
 const root=fs.mkdtempSync(join(tmpdir(),'gmo-joint-'));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const dshDir=join(root,'.dsh/profiles/desktop'),agyDir=join(root,'.gemini/config');
 const home=join(root,'.gemini/orchestrator'),backupDir=join(home,'backups');
 const d=join(dshDir,'cordis.patch.yml'),a=join(agyDir,'plugins/gemini-app/mcp_config.json');
 const yaml='    - id: mcp-gemini_app_bridge\r\n          GEMINI_EXTENSION_PORT: "17321"\r\n';
 const agy=JSON.stringify({mcpServers:{bridge:{env:{GEMINI_EXTENSION_PORT:'17321'}}}},null,2);
 for(const dir of [dshDir,dirname(a),home])fs.mkdirSync(dir,{recursive:true});
 fs.writeFileSync(d,yaml);fs.writeFileSync(a,agy);
 fs.writeFileSync(join(home,'profiles.json'),JSON.stringify([{id:'pro-1',chrome:'Default',weight:1,caps:[],enabled:true,port:17331}]));
 const run=mode=>runInstaller({mode,dshDir,agyDir,backupDir});
 assert.equal(run('apply').applied,true);
 assert.equal(change('apply',root).port,'17331');
 const wrapped=fs.readFileSync(d,'utf8').replace('bridge-pro-1','bridge-'+String.fromCharCode(92,13,10)+'            pro-1').replace('config: {','config: \n        {');
 const unrelated='# keep other changes\n';
 fs.writeFileSync(d,unrelated+wrapped);
 assert.equal(change('rollback',root).port,'17321');
 assert.equal(run('rollback').rolledBack,true);
 assert.equal(fs.readFileSync(d,'utf8'),unrelated+yaml);
 assert.equal(fs.readFileSync(a,'utf8'),agy);
 for(const f of ['mcp_config.json','hooks.json'])assert.equal(fs.existsSync(join(agyDir,f)),false);
});