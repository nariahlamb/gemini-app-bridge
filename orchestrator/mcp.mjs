import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
const host=process.argv[2], base='http://127.0.0.1:17421';
if(!['agy','dsh','cli'].includes(host))throw Error('expected host');
const str={type:'string'},arr={type:'array',items:str};
const object=(properties,required=[])=>({type:'object',properties,required,additionalProperties:false});
const task=object({session:str,workspace:str,prompt:str,key:str,lane:str,profile:str,role:str,model:{enum:['Neon','Hydrogen'],type:'string'},files:arr,writeScope:arr,checks:arr,caps:arr},['workspace','session','prompt','key']);
const ref=object({id:str,workspace:str,session:str,ticket:str,waitMs:{type:'integer',minimum:0,maximum:55000}},['id']);
ref.anyOf=[{required:['ticket']},{required:['workspace','session']}];
const tools=[['gemini_delegate','Chrome 池委派。绝对 workspace、唯一会话 session、每轮幂等 key。多文件只传相对路径，writeScope 指定允许的候选文件，checks 可选 node-check、json-parse。',task],['gemini_delegate_batch','提交至多20份独立任务；不同 lane 可并行。',object({tasks:{type:'array',items:task,maxItems:20}},['tasks'])],['gemini_collect','取任务结果：手工任务带原 workspace、session；自动任务带通知中的 ticket。',ref],['gemini_task_status','读取任务状态，归属字段同 collect',ref],['gemini_task_cancel','请求取消，归属字段同 collect',ref],['gemini_metrics','本地 Worker 健康与调用统计'],['gemini_policy','当前调度模式及角色']].map(([name,description,inputSchema=object({})])=>({name,description,inputSchema}));
async function ensure(){
 const ok=async()=>{try{return (await (await fetch(base+'/health',{signal:AbortSignal.timeout(500)})).json()).service==='gmo-v1'}catch{return false}};
 if(await ok())return;
 const child=spawn(process.execPath,[join(import.meta.dirname,'server.mjs')],{detached:true,windowsHide:true,stdio:'ignore'});child.unref();
 for(let i=0;i<30;i++){await delay(100);if(await ok())return}
 throw Error('orchestrator unavailable');
}
const ready=ensure().then(()=>true,()=>false);
async function call(msg){
 if(msg.method==='initialize')return {protocolVersion:msg.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'gemini_orchestrator',version:'1.0.0'},instructions:'先遵守用户仅本地、不外发或指定工具的要求。常规工程、调研、审查和文稿任务需要 Gemini 时统一走 gemini_orchestrator，不调用兼容直连 gemini_ask。已有本轮 [GMO] 通知先用 gemini_collect 取件，未确认状态前不重发。池不可用先查任务，再由本地工具或原生代理补缺。仅指定 Gem、NotebookLM、生图、Canvas、指定远端会话及其管理使用 pro-1 专用直连。手工任务保留原 workspace 和 session。'};
 if(msg.method==='tools/list')return {tools};
 if(msg.method==='ping')return {};
 if(msg.method!=='tools/call'||!tools.some(t=>t.name===msg.params.name))throw Error('unsupported method');
 if(!await ready)await ensure();
 const res=await fetch(base+'/internal/tool',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({host,name:msg.params.name,args:msg.params.arguments}),signal:AbortSignal.timeout(65000)});
 return {isError:!res.ok,content:[{type:'text',text:await res.text()}]};
}
const send=x=>process.stdout.write(JSON.stringify(x)+'\n');
createInterface({input:process.stdin}).on('line',line=>{let m;try{m=JSON.parse(line)}catch{return}if(m.id==null)return;
 call(m).then(result=>send({jsonrpc:'2.0',id:m.id,result}),e=>send({jsonrpc:'2.0',id:m.id,error:{code:-32603,message:e.message}}))});
