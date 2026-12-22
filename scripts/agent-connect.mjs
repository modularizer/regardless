/** Explicit local onboarding for the existing restricted agent gateway. */
import { createHash, randomBytes } from "node:crypto";
import { constants, closeSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { ensureRemoteAccessSecret } from "./remote-access-secret.mjs";

const key = "REGARDLESS_AGENT_CREDENTIALS";
const agentName = /^[a-z][a-z0-9_-]{0,47}$/;
const hash = /^[a-f0-9]{64}$/;
const bearer = /^[A-Za-z0-9_-]{32,128}$/;
const defaultRoot = fileURLToPath(new URL("..", import.meta.url));
const defaultTokenDir = join(homedir(), ".config", "regardless", "agents");

function validName(id) {
  if (!agentName.test(id ?? "") || id === "legacy") throw new Error("Use a lowercase agent name, like weather-assistant.");
  return id;
}

function privateRead(file, optional=false, privateOnly=false) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > 500_000 || (privateOnly && (info.mode & 0o077) !== 0))
      throw new Error("Expected a small regular file with appropriate permissions.");
    return readFileSync(fd, "utf8");
  } catch (error) {
    if (optional && error.code === "ENOENT") return "";
    throw error;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function readRegistry(dotenv) {
  const row = new RegExp("^[ \\t]*(?:export[ \\t]+)?" + key + "[ \\t]*=.*$", "gm");
  const matching = [...dotenv.matchAll(row)];
  const env = parseEnv(dotenv);
  const value = env[key];
  if (matching.length > 1 || (value && (!matching.length || parseEnv(matching[0][0])[key] !== value)))
    throw new Error("Use one single-line named-agent registry in .env before editing credentials.");
  let agents = [];
  if (value !== undefined) {
    try { agents = JSON.parse(value); } catch { throw new Error("Named-agent registry in .env is invalid."); }
  }
  const ids = new Set(), digests = new Set();
  if (!Array.isArray(agents) || agents.length > 64 || agents.some(agent => {
    if (!agent || Object.keys(agent).length !== 2 || !agentName.test(agent.id ?? "") || agent.id === "legacy" ||
        !hash.test(agent.sha256 ?? "") || ids.has(agent.id) || digests.has(agent.sha256)) return true;
    ids.add(agent.id); digests.add(agent.sha256); return false;
  })) throw new Error("Existing named-agent registry is invalid; it was not changed.");
  return {agents,row};
}

export function changeCredential(action,id,{root=defaultRoot,tokenDir=defaultTokenDir}={}) {
  validName(id);
  if (action !== "add" && action !== "remove") throw new Error("Invalid credential action.");
  const envPath=join(root,".env"), lock=join(root,".env.admin-lock");
  const locked=openSync(lock,"wx",0o600);
  const temp=join(root,".env.agent-connect."+randomBytes(8).toString("hex"));
  const tokenFile=join(tokenDir,id+".token");
  let created=false;
  try {
    const current=privateRead(envPath,true);
    const {agents,row}=readRegistry(current);
    const existing=agents.some(a=>a.id===id);
    if (action==="add" && existing) throw new Error("That name is already enrolled. Revoke it before replacing it.");
    if (action==="remove" && !existing) throw new Error("There is no named credential to revoke.");
    let next=agents.filter(a=>a.id!==id);
    if (action==="add") {
      if (next.length>=64) throw new Error("The named-agent registry is full.");
      const token=randomBytes(32).toString("base64url");
      next.push({id,sha256:createHash("sha256").update(token,"ascii").digest("hex")});
      mkdirSync(tokenDir,{mode:0o700,recursive:true});
      const dir=lstatSync(tokenDir);
      if (!dir.isDirectory() || (dir.mode&0o077)!==0) throw new Error("The token directory must be private (mode 0700).");
      writeFileSync(tokenFile,token+"\n",{mode:0o600,flag:"wx"});
      created=true;
    }
    const serialized=key+"='"+JSON.stringify(next)+"'";
    const updated=current.match(row) ? current.replace(row,()=>serialized)
      : current+(current && !current.endsWith("\n") ? "\n" : "")+serialized+"\n";
    writeFileSync(temp,updated,{mode:0o600,flag:"wx"});
    renameSync(temp,envPath);
    if (action==="remove") {
      try { unlinkSync(tokenFile); } catch (error) { if(error.code!=="ENOENT") return {id,tokenFile,cleanupNeeded:true}; }
    }
    return {id,tokenFile};
  } catch (error) {
    if (created) unlinkSync(tokenFile);
    throw error;
  } finally {
    closeSync(locked);
    try { unlinkSync(temp); } catch (error) { if(error.code!=="ENOENT") throw error; }
    unlinkSync(lock);
  }
}

function baseUrl(input,root) {
  if (!input) {
    const env=parseEnv(privateRead(join(root,".env"),true));
    const port=Number(env.REGARDLESS_AGENT_PORT ?? 3001);
    if (!Number.isInteger(port) || port<1024 || port>65535) throw new Error("Set a valid REGARDLESS_AGENT_PORT in .env.");
    return new URL("http://127.0.0.1:"+port);
  }
  const url=new URL(input);
  if (url.protocol!=="https:" || url.username || url.password || url.search || url.hash || !["/","/mcp"].includes(url.pathname))
    throw new Error("Use the trusted gateway HTTPS origin or its /mcp URL, with no credentials or query string.");
  return new URL(url.origin);
}

/** Verify read-only manifest, anonymous rejection and route isolation without ever printing a bearer. */
export async function checkConnection(id,input,{root=defaultRoot,tokenDir=defaultTokenDir,fetcher=fetch}={}) {
  const endpoint=baseUrl(input,root);
  const token=privateRead(join(tokenDir,validName(id)+".token"),false,true).trim();
  if (!bearer.test(token)) throw new Error("The named agent token file is invalid.");
  const read=(path,auth)=>fetcher(new URL(path,endpoint),{
    method:"GET",redirect:"error",signal:AbortSignal.timeout(8000),...(auth ? {headers:{Authorization:"Bearer "+token}} : {}),
  });
  const [manifest,anonymous,admin]=await Promise.all([read("/agentCapabilities",true),read("/agentCapabilities",false),read("/",false)]);
  if (manifest.status!==200 || anonymous.status!==403 || admin.status!==404)
    throw new Error("Gateway checks failed (authenticated "+manifest.status+", anonymous "+anonymous.status+", root "+admin.status+"). Do not share this endpoint yet.");
  if (!manifest.headers.get("content-type")?.includes("application/json") || !Array.isArray((await manifest.json()).tools))
    throw new Error("The endpoint did not return a Regardless tools manifest.");
  return new URL("/mcp",endpoint).href;
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [action,id,input,...rest]=process.argv.slice(2);
  try {
    if (rest.length || !["add","remove","check"].includes(action) || !id || (input && action!=="check"))
      throw new Error("Usage: npm run agent:connect -- add|check|remove NAME [HTTPS_ORIGIN for check]");
    if (action==="check") {
      const endpoint=await checkConnection(id,input);
      console.log("Gateway verified. MCP URL: "+endpoint);
    } else {
      if(action==="add")ensureRemoteAccessSecret(defaultRoot);
      const result=changeCredential(action,id);
      if (action==="add") console.log("Created "+id+". Import this file into the client's secure credential field: "+result.tokenFile);
      else console.log("Revoked "+id+" in .env."+ (result.cleanupNeeded ? " Remove the local token file manually." : ""));
      console.log("Apply the change: docker compose --profile agent up -d --build app agent-gateway");
    }
  } catch(error) {
    console.error(error instanceof Error ? error.message : "Agent setup failed.");
    process.exitCode=1;
  }
}
