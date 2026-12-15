// Integration tests for orchestrator/hosts (Node 24 built-in node:test, zero dependencies)
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

import { apply as applyDshPlugin } from "../dsh-plugin/index.mjs";
import { handleHookEvent as handleAgyHook } from "../agy-hooks/hook.mjs";
import { runInstaller } from "../install.mjs";

function startMockServer() {
  const received = [];
  const server = http.createServer((req, res) => {
    if (req.method === "POST" && req.url === "/internal/hook") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const parsed = JSON.parse(body);
        received.push(parsed);
        res.writeHead(200, { "content-type": "application/json" });
        const notice = parsed.event === "pre" ? "[GEMINI_ORCHESTRATOR NOTICE] Plan ready" : "";
        res.end(JSON.stringify({ notice }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}/internal/hook`,
        received,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('DSH pre-step: root only and one next',async()=>{
 let handler,seen=[];applyDshPlugin({on:(name,fn)=>{assert.equal(name,'agent/pre-step');handler=fn}},{fetchImpl:async(url,opts)=>{seen.push(JSON.parse(opts.body));return {ok:true,json:async()=>({notice:'queued'})}}});
 const header={id:'s',cwd:'/repo'};const messages=[{source:{kind:'user'},content:[{type:'text',text:'研究项目'}]}];
 let n=0;const next=async()=>{n++;return {messages:[]}};
 const r=await handler({agent:{session:{header}},messages},next);assert.equal(r.messages[0].content[0].text,'queued');
 await handler({agent:{session:{header,parentSessionId:'p'}},messages},next);assert.equal(n,2);assert.equal(seen.length,1);assert.equal(seen[0].text,'研究项目');
});
test("AGY Hooks: pre/post/stop, subagent exclusion, offline silent", async () => {
  const srv = await startMockServer();
  try {
    // Subagent excluded
    const subRes = await handleAgyHook("pre", { is_subagent: true, session_id: "s1", prompt: "hi" }, { hookUrl: srv.url });
    assert.equal(subRes.notice, "");
    assert.equal(srv.received.length, 0);

    // Real pre
    const preRes = await handleAgyHook("pre", { conversationId:"agy-1", rootConversationId:"agy-1", cwd:"/repo",lastUserInput:"Fix bug", turn_id: "t1" }, { hookUrl: srv.url });
    assert.equal(preRes.notice, "[GEMINI_ORCHESTRATOR NOTICE] Plan ready");
    assert.equal(srv.received[0].host, "agy");
    assert.equal(srv.received[0].turn, "t1");

    // Post with review signal
    await handleAgyHook("post", { session_id: "agy-1", workspace: "/repo", needs_review: true, turn_id: "t1" }, { hookUrl: srv.url });
    assert.equal(srv.received[1].event, "post");
    assert.equal(srv.received[1].signal, "review");
    assert.equal(srv.received[1].text, "");

    // Offline silent
    const offRes = await handleAgyHook("pre", { session_id: "agy-1", prompt: "hi", turn_id: "t2" }, { hookUrl: "http://127.0.0.1:1/dead", timeoutMs: 150 });
    assert.equal(offRes.notice, "");
  } finally {
    await srv.close();
  }
});

for (const changed of [false,true]) test('Installer: guarded rollback '+(changed?'with external edits':'on clean config'),()=>{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "orch-inst-"));
  try {
    const dshDir = path.join(tmp, ".dsh");
    const agyDir = path.join(tmp, ".gemini", "antigravity");
    const backupDir = path.join(tmp, "backups");
    fs.mkdirSync(dshDir, { recursive: true });
    fs.mkdirSync(agyDir, { recursive: true });

    const agyMcpPath = path.join(agyDir, "mcp_config.json");
    fs.writeFileSync(agyMcpPath, JSON.stringify({ mcpServers: { existing_srv: { command: "echo" } } }, null, 2));

    // 1. Dry-run
    const dry = runInstaller({ mode: "dry-run", dshDir, agyDir, backupDir });
    assert.equal(dry.applied, false);
    assert.equal(fs.existsSync(path.join(dshDir, "settings.json")), false);

    // 2. Apply
    const app = runInstaller({ mode: "apply", dshDir, agyDir, backupDir });
    assert.equal(app.applied, true);
    const agyAfter = JSON.parse(fs.readFileSync(agyMcpPath, "utf8"));
    assert.ok(agyAfter.mcpServers.existing_srv, "existing MCP preserved");
    assert.ok(agyAfter.mcpServers.gemini_orchestrator, "gemini_orchestrator added");
    assert.equal(agyAfter.mcpServers.gemini_orchestrator.args[1], "agy");

    const hp=JSON.parse(fs.readFileSync(path.join(agyDir,'hooks.json')))['gemini-orchestrator'];assert.match(hp.PreInvocation[0].command,/hook.mjs.*pre/);
    assert.match(fs.readFileSync(path.join(dshDir,'cordis.patch.yml'),'utf8'),/mcp-gemini_orchestrator/);
    fs.writeFileSync(agyMcpPath,'{}');const rollback=()=>runInstaller({mode:'rollback',dshDir,agyDir,backupDir});
    assert.equal(rollback().rolledBack,false);fs.writeFileSync(agyMcpPath,JSON.stringify(agyAfter,null,2)+'\n');const config=path.join(dshDir,'cordis.patch.yml');
    if(changed){
    const formatted='# unrelated change'+fs.readFileSync(config,'utf8').replace('config: {','config: '+String.fromCharCode(10)+'        {');
    fs.writeFileSync(config,formatted.replace('90000','90001'));
    assert.equal(rollback().rolledBack,false);
    fs.writeFileSync(config,formatted);
    assert.equal(rollback().rolledBack,true);
    assert.equal(fs.readFileSync(config,'utf8'),'# unrelated change');
    }else{
      assert.equal(rollback().rolledBack,true);
      assert.equal(fs.existsSync(config),false);
    }
    assert.ok(JSON.parse(fs.readFileSync(agyMcpPath)).mcpServers.existing_srv);
  }finally{fs.rmSync(tmp,{recursive:true,force:true})}
});
