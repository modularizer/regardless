import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const git=promisify(execFile);
const projectRoot=fileURLToPath(new URL("../",import.meta.url));
const files=/\.(?:ts|tsx|js|jsx|mjs|cjs|css|html|md|svg|json|yaml|yml|sql|txt|test)$/i;
function pathParts(path) {
  return typeof path==="string" && path.length<=180 && /^[a-z0-9_./-]+$/i.test(path) && !path.startsWith("/") &&
    path.split("/").every(p=>p && !p.startsWith(".") && !/^(?:secrets?|credentials?|node_modules|vendor|private|data|local-config)(?:[._-]|$)/i.test(p));
}
export function isAskSourcePath(path) {
  return pathParts(path) && files.test(path) &&
    (/^(?:public|src|scripts|docs|db|resources|tests)\//.test(path) || /^(?:README\.md|package\.json|tsconfig(?:\.[a-z]+)?\.json)$/.test(path));
}
const EDIT_LIMIT = 5000;
const sha = text => createHash("sha256").update(text).digest("hex");
const editable = path => isAskSourcePath(path) && /^(?:src|public|scripts|docs)\//.test(path) &&
  !/(?:^|\/)(?:auth|secrets?|credentials?|config|token|password)(?:[-_.]|$)/i.test(path);
export function createAskProjectSource({root=projectRoot,draftsDirectory,editCheckout=false}={}) {
  const drafts=new Map(), edits=[];
  let pending=Promise.resolve();
  let indexed;
  const tracked=()=>indexed ??= git("git",["-C",root,"ls-files","-z"],{timeout:3500,maxBuffer:1_000_000})
    .then(r=>new Set(r.stdout.split("\0").filter(isAskSourcePath))).catch(()=>null);
  const listings=()=>[...drafts.entries()].map(([path,text])=>({path,text}));
  async function current(path,writing=false) {
    const paths=await tracked();
    if(!paths?.has(path))return {status:"not-tracked"};
    const base=await realpath(root).catch(()=>null);
    const target=await realpath(resolve(root,path)).catch(()=>null);
    if(!base || !target || relative(base,target)!==path)return {status:"not-a-source-file"};
    const handle=await open(target,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)).catch(()=>null);
    if(!handle)return {status:"not-a-source-file"};
    try {
      const info=await handle.stat();
      if(!info.isFile() || info.size>1_000_000 || writing && info.nlink!==1)return {status:"not-a-source-file"};
      const bytes=await handle.readFile();
      const text=bytes.toString("utf8");
      if(bytes.length>1_000_000 || text.includes("\0") || !Buffer.from(text).equals(bytes))return {status:"not-a-text-file"};
      return {status:"found",path,target,text,info,revision:sha(bytes)};
    } finally { await handle.close(); }
  }
  async function replace({path,revision,before,after}={}) {
    if(!editCheckout)return {status:"dev-checkout-disabled"};
    if(!editable(path) || typeof revision!=="string" || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof before!=="string" || typeof after!=="string" || !before.length || before.length>EDIT_LIMIT ||
      after.length>EDIT_LIMIT || before===after || before.includes("\0") || after.includes("\0"))
      return {status:"invalid-edit"};
    const old=await current(path,true);
    if(old.status!=="found")return {status:old.status};
    if(old.revision!==revision)return {status:"stale-revision",detail:"Read the file again before editing."};
    const index=old.text.indexOf(before);
    if(index<0 || old.text.indexOf(before,index+1)>=0)return {status:"non-unique-match"};
    const next=old.text.slice(0,index)+after+old.text.slice(index+before.length);
    if(Buffer.byteLength(next)>1_000_000)return {status:"file-too-large"};
    const temp=join(dirname(old.target),".regardless-edit-"+randomUUID());
    try {
      await writeFile(temp,next,{flag:"wx",mode:old.info.mode&0o777});
      const latest=await current(path,true);
      if(latest.status!=="found" || latest.target!==old.target || latest.info.ino!==old.info.ino ||
        latest.info.dev!==old.info.dev || latest.revision!==old.revision)return {status:"stale-revision"};
      await rename(temp,old.target);
      const receipt={path,revision:sha(next),line:old.text.slice(0,index).split("\n").length};
      edits.push(receipt);
      return {status:"applied",...receipt};
    } finally { await rm(temp,{force:true}).catch(()=>{}); }
  }
  return {
    async list(prefix=""){
      if(typeof prefix!=="string" || prefix.length>150 || prefix && !pathParts(prefix.replace(/\/$/,"")))return {status:"invalid-path"};
      const paths=await tracked();
      return paths ? {status:"found",paths:[...paths].filter(path=>path.startsWith(prefix)).slice(0,100)} : {status:"project-checkout-unavailable"};
    },
    async read(path,offset=0){
      if(!isAskSourcePath(path) || !Number.isInteger(offset) || offset<0)return {status:"invalid-path"};
      const file=await current(path);
      if(file.status!=="found")return {status:file.status};
      const {text,revision}=file;
      return {status:"found",path,text:text.slice(offset,offset+6000),nextOffset:offset+6000<text.length ? offset+6000 : null,
        ...(editCheckout && editable(path) ? {revision} : {})};
    },
    async writeDraft(path,text){
      if(!draftsDirectory || !isAskSourcePath(path) || typeof text!=="string" || text.length>6500 || text.includes("\0") ||
         drafts.size>=2 && !drafts.has(path))return {status:"invalid-draft"};
      const out=join(draftsDirectory,path);
      await mkdir(dirname(out),{recursive:true,mode:0o700});
      await writeFile(out,text,{mode:0o600});
      drafts.set(path,text);
      return {status:"draft-written",path,notApplied:true};
    },
    async draft(path){
      if(!drafts.has(path))return {status:"missing"};
      return {status:"found",path,text:await readFile(join(draftsDirectory,path),"utf8")};
    },
    listings,
    editCheckout,
    applyEdit(input){
      const run=pending.then(()=>replace(input));
      pending=run.catch(()=>{});
      return run;
    },
    edited:()=>edits.slice(-24),
  };
}
