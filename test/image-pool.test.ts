import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ImagePool, isPoolImage } from "../src/core/image-pool.js";
import { checkImagePaths, imageProfiles } from "../src/core/image-workers.js";
import { imageQuotaNotice } from "../src/core/image-quota.js";
import type { JobSnapshot } from "../src/core/job-manager.js";

const text = "一旦您的额度重置，我就可以创建更多图片。请在“设置”中查看您的使用情况。";
const args = {prompt:"private",feature:"create_image",downloadImagesDir:"out"} as const;
const snapshot = (id: string, status: string, extra = {}) => ({jobId:id,status,updatedAt:Date.now(),...extra} as JobSnapshot);
const quota = (id: string) => snapshot(id,"failed",{error:"Image generation returned no usable image: no image data",response:{markdown:text}});
const ok = (id: string) => snapshot(id,"completed",{response:{savedImages:[{path:"out/a.png"}]}});
function fixture(results: JobSnapshot[], ids = ["p1","p2"], file?:string) {
  const calls:string[] = [];
  const available = async () => ({ids,busy:[],capacity:2,open:(profile:string)=>({
    ask:async (input:typeof args & {wait?:boolean}) => {
      expect(input.wait).toBe(false); calls.push(profile);return snapshot(results[0].jobId,"running");
    },
    poll:async (id:string,cancel:boolean)=>cancel?snapshot(id,"stopped"):results.shift()!,close:async()=>{},
  })});
  return {pool:new ImagePool(available,file),calls};
}
const tick = async () => { for (let i=0;i<20;i++) await Promise.resolve(); };
afterEach(()=>vi.useRealTimers());

it("retains the parent id across older workers and skips the cooled profile on the next call",async()=>{
  const {pool,calls}=fixture([quota("fast_a"),ok("fast_b"),ok("fast_c")]);
  const {job}=await pool.submit({...args,wait:false});
  const final=await pool.poll(job.jobId,1000);
  expect(job.jobId).toMatch(/^img_/);
  expect(final).toMatchObject({jobId:job.jobId,status:"completed",profileId:"p2",attempts:[
    {profileId:"p1",jobId:"fast_a",status:"quota_limited"},{profileId:"p2",jobId:"fast_b",status:"completed"}]});
  expect(final.response?.savedImages?.[0].path).toBe("out/a.png");
  await pool.submit(args);
  expect(calls).toEqual(["p1","p2","p2"]);
});

it("rotates healthy profiles and does not route pinned or inline requests",async()=>{
  const {pool,calls}=fixture([ok("a"),ok("b"),ok("c")]);
  for(let i=0;i<3;i++) await pool.submit(args);
  expect(calls).toEqual(["p1","p2","p1"]);
  for(const opt of [{authUser:"0"},{sessionKey:"s"},{conversationId:"c"},{gemId:"g"},{keepInHistory:true},
    {isolation:"session" as const},{includeImagesInline:true},{feature:"default" as const},{notebookIds:["n"]}])
    expect(isPoolImage({...args,...opt})).toBe(false);
});

it.each(["failed","gated","timed_out","stopped","quota_limited"])("never replays an ambiguous %s",async status=>{
  const {pool,calls}=fixture([snapshot("x",status,{error:"no bytes",response:{markdown:text,failedImages:[{}]}})]);
  expect((await pool.submit(args)).job.status).toBe(status);
  expect(calls).toEqual(["p1"]);
});

it("keeps only cooldown metadata on disk and resumes by itself after the last profile cools",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"image-pool-")),file=join(dir,"limits.json");
  try {
    vi.useFakeTimers();
    const {pool,calls}=fixture([quota("a"),quota("b"),ok("c")],undefined,file);
    const {job}=await pool.submit({...args,wait:false});
    await tick();
    expect((await pool.poll(job.jobId)).phase).toBe("waiting_quota");
    expect(fixture([],undefined,file).pool.status().cooldowns).toHaveLength(2);
    expect(readFileSync(file,"utf8")).not.toContain(args.prompt);
    await vi.advanceTimersByTimeAsync(3599999);
    expect(calls).toEqual(["p1","p2"]);
    await vi.advanceTimersByTimeAsync(1);
    expect((await pool.poll(job.jobId)).status).toBe("completed");
    expect(calls).toEqual(["p1","p2","p1"]);
    expect(pool.status().cooldowns[0].state).toBe("probe_due");
  } finally {rmSync(dir,{recursive:true,force:true});}
});

it("cancels a sleeping request without making another call",async()=>{
  const {pool,calls}=fixture([quota("a")],["p1"]);
  const {job}=await pool.submit({...args,wait:false});await tick();
  expect((await pool.poll(job.jobId,100,true)).status).toBe("stopped");
  expect(calls).toEqual(["p1"]);
});

it("rotates after an explicit pre-submit image-feature miss", async () => {
  const calls:string[] = [];
  const unavailable = 'PRE_SUBMIT_FEATURE_UNAVAILABLE: Feature "create_image" control was not found on the current Gemini page.';
  const pool = new ImagePool(async () => ({ids:["p1","p2"],busy:[],capacity:2,open:(profile:string)=>({
    ask:async () => {calls.push(profile);if(profile === "p1") throw Error(unavailable);return snapshot("child-p2","completed",{response:{savedImages:[{path:"out/a.png"}]}})},
    poll:async id=>snapshot(id,"completed",{response:{savedImages:[{path:"out/a.png"}]}}),close:async()=>{},
  })}));
  const {job}=await pool.submit({...args,wait:false});
  const result=await pool.poll(job.jobId,1000);
  expect(calls).toEqual(["p1","p2"]);
  expect(result).toMatchObject({status:"completed",attempts:[
    {profileId:"p1",status:"feature_unavailable"},{profileId:"p2",jobId:"child-p2",status:"completed"},
  ]});
  expect(result.error).toBeUndefined();
  expect(pool.status().cooldowns).toEqual([]);
});

it("stops finitely when every profile lacks the feature control", async () => {
  const calls:string[]=[];
  const pool=new ImagePool(async()=>({ids:["p1","p2"],busy:[],capacity:2,open:(profile:string)=>({
    ask:async()=>{calls.push(profile);throw Error('Feature "create_image" control was not found on the current Gemini page.')},
    poll:async id=>snapshot(id,"running"),close:async()=>{},
  })}));
  const {job}=await pool.submit({...args,wait:false});
  const result=await pool.poll(job.jobId,1000);
  expect(calls).toEqual(["p1","p2"]);
  expect(result.status).toBe("failed");
  expect(result.error).toContain("IMAGE_FEATURE_UNAVAILABLE");
  expect(result.error).toContain("no prompt was submitted");
  expect(result.attempts.map(a=>a.status)).toEqual(["feature_unavailable","feature_unavailable"]);
  expect(pool.status().cooldowns).toEqual([]);
});

it("does not retry other errors or ambiguous transport failures",async()=>{
  const calls:string[]=[];
  const pool=new ImagePool(async()=>({ids:["p1","p2"],busy:[],capacity:2,open:(profile:string)=>({
    ask:async()=>{calls.push(profile);throw Error("socket disconnected")},poll:async id=>snapshot(id,"running"),close:async()=>{},
  })}));
  const {job}=await pool.submit({...args,wait:false});
  const result=await pool.poll(job.jobId,1000);
  expect(result.error).toMatch(/IMAGE_UNCERTAIN/);
  expect(calls).toEqual(["p1"]);
});

it("does not replay on a broken transport",async()=>{
  const {pool,calls}=fixture([]);
  const {job}=await pool.submit(args);
  expect(job.error).toMatch(/UNCERTAIN/);
  expect(calls).toEqual(["p1"]);
});

it("opts in by an ordered profile allowlist and rejects invalid settings", () => {
  expect(imageProfiles({})).toEqual([]);
  expect(imageProfiles({imagePool:["work", "art", "work"]})).toEqual(["work", "art"]);
  expect(imageProfiles({imagePool:["work", "../other"]})).toEqual([]);
});

it("checks the output and every input against the same authorized root", () => {
  const dir = mkdtempSync(join(tmpdir(), "image-policy-"));
  try {
    const config = {roots:[dir]};
    const input = {...args, downloadImagesDir:join(dir,"output"), files:[join(dir,"ref.png")]};
    expect(() => checkImagePaths(config,input)).not.toThrow();
    expect(() => checkImagePaths({},input)).toThrow(/authorized workspace/);
    expect(() => checkImagePaths(config,{...input, files:[tmpdir()]})).toThrow(/authorized workspace/);
    expect(() => checkImagePaths(config,{...input, downloadImagesDir:tmpdir()})).toThrow(/authorized workspace/);
    expect(() => checkImagePaths(config,args)).toThrow(/absolute/);
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

it("identifies only explicit notices",()=>{
  expect(imageQuotaNotice(text)).toBe(true);
  expect(imageQuotaNotice("I can create more images once your limit resets.")).toBe(true);
  expect(imageQuotaNotice("You’ve reached your image generation limit.")).toBe(true);
  expect(imageQuotaNotice("教程："+text)).toBe(false);
  expect(imageQuotaNotice("429 quota exceeded")).toBe(false);
});
