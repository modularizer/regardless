/** Provision the installation's remote-access signing key on the host, never in a response. */
import { randomBytes } from "node:crypto";
import { closeSync, constants, fchmodSync, fstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseHostEnv } from "./host-env.mjs";

export const remoteAccessSecretName = "REGARDLESS_REMOTE_ACCESS_SECRET";
const isRemoteSecret = value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value) &&
  Buffer.from(value,"base64url").length === 32 && Buffer.from(value,"base64url").toString("base64url") === value;
const readFlags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

function readEnv(path) {
  let fd;
  try {
    fd=openSync(path,readFlags);
    const stat=fstatSync(fd);
    if(!stat.isFile() || stat.size>1024*1024)throw new Error("Expected a regular .env file.");
    return {text:readFileSync(fd,"utf8"),mode:stat.mode&0o600};
  } catch (error) {
    if(error?.code==="ENOENT")return {text:"",mode:0o600};
    throw error;
  } finally {
    if(fd!==undefined)closeSync(fd);
  }
}

/** Return only whether a key was created. Explicit environment overrides stay out of the file. */
export function ensureRemoteAccessSecret(root,env=process.env) {
  const name=remoteAccessSecretName;
  if(env[name]!==undefined) {
    if(!isRemoteSecret(env[name]))throw new Error("Invalid external remote access secret.");
    return false;
  }
  const path=join(root,".env"), lockPath=join(root,".env.admin-lock");
  const lock=openSync(lockPath,"wx",0o600);
  const staged=join(root,".env.remote-"+randomBytes(12).toString("hex"));
  let fd,created=false;
  try {
    const {text,mode}=readEnv(path);
    const settings=parseHostEnv(text);
    if(Object.hasOwn(settings,name)) {
      if(!isRemoteSecret(settings[name]))throw new Error("Invalid remote access secret in .env.");
      return false;
    }
    const newline=text.includes("\r\n") ? "\r\n" : "\n";
    fd=openSync(staged,"wx",0o600);
    created=true;
    writeFileSync(fd,text+(text && !text.endsWith("\n") ? newline : "")+
      name+"="+randomBytes(32).toString("base64url")+newline);
    // Keep private owner bits already in use, but never give a newly written secret group or public access.
    fchmodSync(fd,mode & 0o400 ? mode : 0o600);
    closeSync(fd);
    fd=undefined;
    renameSync(staged,path);
    return true;
  } finally {
    if(fd!==undefined)closeSync(fd);
    if(created)rmSync(staged,{force:true});
    closeSync(lock);
    rmSync(lockPath,{force:true});
  }
}
