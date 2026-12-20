import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { changeCredential, checkConnection } from "./agent-connect.mjs";

function fixture(run) {
  return async () => {
    const root=mkdtempSync(join(tmpdir(),"regardless-connect-test-"));
    try { await run({root,tokenDir:join(root,"agents")}); }
    finally { rmSync(root,{recursive:true,force:true}); }
  };
}
test("add stores only a named hash in dotenv and revokes one agent without disrupting another",fixture(options=>{
  const env=join(options.root,".env");
  writeFileSync(env,"PORT=4321\n# keep this\n");
  const one=changeCredential("add","first",options);
  const two=changeCredential("add","second",options);
  const secret=readFileSync(one.tokenFile,"utf8").trim();
  assert.equal(statSync(one.tokenFile).mode&0o777,0o600);
  assert.equal(statSync(env).mode&0o777,0o600);
  const text=readFileSync(env,"utf8"), parsed=parseEnv(text);
  assert.match(text,/# keep this/);
  assert.ok(!text.includes(secret));
  assert.equal(parsed.PORT,"4321");
  assert.equal(JSON.parse(parsed.REGARDLESS_AGENT_CREDENTIALS)[0].sha256,createHash("sha256").update(secret).digest("hex"));
  assert.throws(()=>changeCredential("add","first",options),/already enrolled/);
  changeCredential("remove","first",options);
  assert.throws(()=>readFileSync(one.tokenFile),/ENOENT/);
  assert.equal(JSON.parse(parseEnv(readFileSync(env,"utf8")).REGARDLESS_AGENT_CREDENTIALS)[0].id,"second");
  assert.ok(readFileSync(two.tokenFile).length);
}));

test("a malformed registry is never overwritten",fixture(options=>{
  const initial="PORT=4000\nREGARDLESS_AGENT_CREDENTIALS='broken'\n";
  const env=join(options.root,".env");
  writeFileSync(env,initial);
  assert.throws(()=>changeCredential("add","first",options),/invalid/);
  assert.equal(readFileSync(env,"utf8"),initial);
}));

test("the checker sends a bearer only to the authenticated route and rejects a redirected or open gateway",fixture(async options=>{
  const {tokenFile}=changeCredential("add","test-agent",options);
  const secret=readFileSync(tokenFile,"utf8").trim();
  const capture=[];
  const fetcher=async (url,opt)=>{
    capture.push({url:String(url),auth:opt.headers?.Authorization});
    assert.equal(opt.redirect,"error");
    if(url.pathname==="/") return new Response(null,{status:404});
    if(!opt.headers) return new Response(null,{status:403});
    return Response.json({tools:[]});
  };
  assert.equal(await checkConnection("test-agent","https://valid.test/mcp",{...options,fetcher}),"https://valid.test/mcp");
  assert.deepEqual(capture.map(item=>item.auth??null),["Bearer "+secret,null,null]);
  await assert.rejects(checkConnection("test-agent","https://somewhere.test",{...options,fetcher:async()=>Response.json({tools:[]})}),/Do not share/);
  await assert.rejects(checkConnection("test-agent","http://invalid.test",{...options,fetcher}),/trusted gateway HTTPS/);
}));
