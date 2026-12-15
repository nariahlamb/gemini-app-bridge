export const name='dsh-gemini-orchestrator';
export function apply(ctx,options={}){
 ctx.on('agent/pre-step',async({agent,messages=[]},next)=>{
  const s=agent?.session,h=s?.header;let notice='';
  if(h?.cwd&&h.id&&!s.parentSession&&!s.parentSessionId&&!h.parentSessionId&&!h.parentSession&&s.origin!=='subagent'&&!agent.isSubagent){
   const user=messages.filter(m=>m?.source?.kind==='user'&&(!m.role||m.role==='user')).at(-1);
   const text=(Array.isArray(user?.content)?user.content:[]).filter(b=>b.type==='text'&&b.source?.kind!=='tool').map(b=>b.text).join('\n');
   try{
    const res=await (options.fetchImpl||fetch)('http://127.0.0.1:17421/internal/hook',{method:'POST',headers:{'content-type':'application/json'},signal:AbortSignal.timeout(800),body:JSON.stringify({host:'dsh',workspace:h.cwd,session:h.id,event:'pre',text,turn:String(user?.id??user?.timestamp??'')})});
    if(res.ok)notice=(await res.json()).notice;
   }catch{}
  }
  const result=await next();if(!notice)return result;
  try{const make=options.make||await import('@deepseek-ai/dsh-llm').then(m=>m.createUserMessage).catch(()=>msg=>({...msg,role:'user',timestamp:Date.now()}));
   return {...result,messages:[...result.messages,make({content:[{type:'text',text:notice}],source:{kind:'gmo:notice'}})]};
  }catch{return result}
 });
}