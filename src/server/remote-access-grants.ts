/** Host-issued grants. The signing secret and grant hashes never leave the server. */
import { createHmac,randomBytes,timingSafeEqual } from "node:crypto";
import { closeSync,constants,fstatSync,mkdirSync,openSync,readFileSync,readdirSync,rmSync,writeFileSync } from "node:fs";
import { isAbsolute,join,resolve } from "node:path";

const oneTimeMs=5*60_000,sessionMs=8*60*60_000;
const remoteSecret=/^[A-Za-z0-9_-]{43}(?![\s\S])/;
const idPattern=/^[a-f0-9]{24}(?![\s\S])/;
const labelPattern=/^[a-z][a-z0-9_-]{0,47}(?![\s\S])/;
const hashPattern=/^[a-f0-9]{64}$/;
const credentialPattern=/^(otp|pass|session)_([a-f0-9]{24})\.([A-Za-z0-9_-]{16,43})$/;
type Kind="otp"|"password";
type Grant={id:string;name:string;kind:Kind;hash:string;createdAt:number;expiresAt:number|null};
type Session={hash:string;expiresAt:number};

export class RemoteAccessGrantError extends Error {
  constructor(readonly status:400|404|409|503,message:string){super(message);}
}
function config(env:NodeJS.ProcessEnv) {
  const {REGARDLESS_REMOTE_ACCESS_DIR:dir=resolve("data","remote-access"),REGARDLESS_REMOTE_ACCESS_SECRET:secret}=env;
  if(!dir || !isAbsolute(dir) || !secret || !remoteSecret.test(secret))return null;
  return {dir,secret};
}
export function remoteAccessConfigured(env=process.env){return config(env)!==null;}
function json(path:string):unknown {
  let fd:number|undefined;
  try {
    fd=openSync(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat=fstatSync(fd);
    if(!stat.isFile()||stat.size>1024||(stat.mode&0o077)!==0)return null;
    return JSON.parse(readFileSync(fd,"utf8"));
  } catch {return null;}
  finally{if(fd!==undefined)closeSync(fd);}
}
function readGrant(dir:string,id:string):Grant|null {
  const data=json(join(dir,id+".json")) as Grant|null;
  return data?.id===id && typeof data.name==="string" && labelPattern.test(data.name) && typeof data.hash==="string" && hashPattern.test(data.hash) &&
    (data.kind==="otp" || data.kind==="password") && Number.isFinite(data.createdAt) &&
    (data.kind==="otp" ? Number.isFinite(data.expiresAt) : data.expiresAt===null) ? data : null;
}
function readSession(dir:string,id:string):Session|null {
  const data=json(join(dir,id+".used","session.json")) as Session|null;
  return data && hashPattern.test(data.hash) && Number.isFinite(data.expiresAt) ? data : null;
}
const digest=(secret:string,credential:string)=>createHmac("sha256",secret).update("remote-access-v1\0"+credential).digest("hex");
const match=(secret:string,credential:string,hash:string)=>timingSafeEqual(Buffer.from(digest(secret,credential),"hex"),Buffer.from(hash,"hex"));
const record=(path:string,data:object)=>writeFileSync(path,JSON.stringify(data),{flag:"wx",mode:0o600});
const view=({id,name,kind,createdAt,expiresAt}:Grant,session:Session|null)=>({id,name,kind,createdAt,expiresAt,
  ...(session ? {sessionExpiresAt:session.expiresAt} : {})});
function grantIds(dir:string) {
  try{return readdirSync(dir).map(file=>/^([a-f0-9]{24})\.json$/.exec(file)?.[1]).filter((id):id is string=>!!id);}
  catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return [];throw error;}
}
export function listRemoteAccessGrants(env=process.env) {
  const c=config(env);
  if(!c)return [];
  return grantIds(c.dir).flatMap(id=>{
    const data=readGrant(c.dir,id);
    return data ? [view(data,readSession(c.dir,id))] : [];
  }).sort((a,b)=>b.createdAt-a.createdAt);
}
export function issueRemoteAccessGrant(name:unknown,kind:unknown,env=process.env,now=Date.now()){
  const c=config(env);
  if(!c)throw new RemoteAccessGrantError(503,"Restart through the host launcher to set up remote access.");
  if(typeof name!=="string" || !labelPattern.test(name) || (kind!=="otp" && kind!=="password"))
    throw new RemoteAccessGrantError(400,"Choose one-time code or password and give it a short name.");
  mkdirSync(c.dir,{recursive:true,mode:0o700});
  for(const id of grantIds(c.dir)){
    const data=readGrant(c.dir,id);
    if(data?.kind==="otp" && data.expiresAt!==null && data.expiresAt+sessionMs<=now)revokeRemoteAccessGrant(id,env);
  }
  if(grantIds(c.dir).length>=64)throw new RemoteAccessGrantError(409,"Revoke an old access grant before adding another.");
  const id=randomBytes(12).toString("hex");
  const token=(kind==="otp"?"otp":"pass")+"_"+id+"."+randomBytes(kind==="otp"?12:24).toString("base64url");
  const grant:Grant={id,name,kind,hash:digest(c.secret,token),createdAt:now,expiresAt:kind==="otp"?now+oneTimeMs:null};
  record(join(c.dir,id+".json"),grant);
  return {...view(grant,null),token};
}
export function revokeRemoteAccessGrant(id:unknown,env=process.env){
  const c=config(env);
  if(!c)throw new RemoteAccessGrantError(503,"Remote access is not configured.");
  if(typeof id!=="string"||!idPattern.test(id))throw new RemoteAccessGrantError(400,"Invalid grant ID.");
  if(!readGrant(c.dir,id))throw new RemoteAccessGrantError(404,"Access grant not found.");
  // Removing the grant invalidates both a password and any related OTP session immediately.
  rmSync(join(c.dir,id+".json"),{force:true});
  rmSync(join(c.dir,id+".used"),{force:true,recursive:true});
  return {revoked:id};
}
export function verifyRemoteAccess(credential:unknown,redeem=false,env=process.env,now=Date.now()):{allowed:boolean;session?:string}{
  const c=config(env);
  const parsed=typeof credential==="string" && credential.length<=100 ? credentialPattern.exec(credential) : null;
  if(!c || !parsed || typeof credential!=="string")return {allowed:false};
  const [,mode,id]=parsed;
  if(!id)return {allowed:false};
  const grant=readGrant(c.dir,id);
  if(!grant)return {allowed:false};
  if(mode==="pass")return {allowed:grant.kind==="password" && match(c.secret,credential,grant.hash)};
  if(grant.kind!=="otp")return {allowed:false};
  if(mode==="session"){
    const saved=readSession(c.dir,id);
    return {allowed:!!saved && saved.expiresAt>now && match(c.secret,credential,saved.hash)};
  }
  if(!redeem || grant.expiresAt===null || grant.expiresAt<=now || !match(c.secret,credential,grant.hash))
    return {allowed:false};
  try {
    // mkdir is atomic across the app and gateway. The code is burned even if issuing the session fails.
    const used=join(c.dir,id+".used");
    mkdirSync(used,{mode:0o700});
    if(!readGrant(c.dir,id)){rmSync(used,{force:true,recursive:true});return {allowed:false};}
    const session="session_"+id+"."+randomBytes(24).toString("base64url");
    record(join(used,"session.json"),{hash:digest(c.secret,session),expiresAt:now+sessionMs});
    return {allowed:true,session};
  } catch {return {allowed:false};}
}
