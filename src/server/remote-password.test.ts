import { mkdtemp,readFile,readdir,rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { expect,it,vi } from "vitest";
import type { IncomingMessage } from "node:http";
import { directLoopbackPeer,presentedRemotePassword,requestRemoteAccess } from "./remote-password.js";
import { issueRemoteAccessGrant,listRemoteAccessGrants,revokeRemoteAccessGrant,verifyRemoteAccess } from "./remote-access-grants.js";

it("bypasses only direct loopback; forwarded headers never establish trust",()=>{
 const request=(remoteAddress:string,headers:IncomingMessage["headers"])=>({socket:{remoteAddress},headers} as IncomingMessage);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"localhost:3000"}))).toBe(true);
 expect(directLoopbackPeer(request("::ffff:127.0.0.1",{host:"[::1]:3000"}))).toBe(true);
 expect(directLoopbackPeer(request("192.168.1.4",{host:"localhost:3000"}))).toBe(false);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"regardless.example"}))).toBe(false);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"localhost","x-forwarded-for":"127.0.0.1"}))).toBe(false);
});
async function withGrants(run:(env:NodeJS.ProcessEnv,dir:string)=>Promise<void>){
 const dir=await mkdtemp(join(tmpdir(),"regardless-access-"));
 const env={REGARDLESS_REMOTE_ACCESS_DIR:dir,REGARDLESS_REMOTE_ACCESS_SECRET:randomBytes(32).toString("base64url")};
 try{await run(env,dir);}
 finally{await rm(dir,{recursive:true,force:true});vi.unstubAllEnvs();}
}
it("stores only a digest, accepts a distinct password with the agent key, and revokes it immediately",()=>withGrants(async(env,dir)=>{
 for(const [key,value] of Object.entries(env))vi.stubEnv(key,value);
 const grant=issueRemoteAccessGrant("weather-reader","password",env);
 const headers={authorization:"Bearer agent-key","x-regardless-access":grant.token};
 expect(requestRemoteAccess(headers)).toEqual({allowed:true});
 expect(requestRemoteAccess({authorization:headers.authorization})).toEqual({allowed:false});
 expect(verifyRemoteAccess(grant.token,false,{})).toEqual({allowed:false});
 expect(presentedRemotePassword({authorization:"Basic "+Buffer.from("guest:"+grant.token).toString("base64")})).toBe(grant.token);
 const files=await readdir(dir);
 expect(files).toEqual([grant.id+".json"]);
 expect(await readFile(join(dir,files[0]!),"utf8")).not.toContain(grant.token);
 expect(JSON.stringify(listRemoteAccessGrants(env))).not.toMatch(/"hash"|"token"/);
 revokeRemoteAccessGrant(grant.id,env);
 expect(requestRemoteAccess(headers)).toEqual({allowed:false});
}));
it("burns an OTP on redemption, expires sessions, and revokes an existing session",()=>withGrants(async(env)=>{
 const now=1_900_000_000_000;
 const grant=issueRemoteAccessGrant("guest","otp",env,now);
 expect(verifyRemoteAccess(grant.token,false,env,now)).toEqual({allowed:false});
 expect(verifyRemoteAccess(grant.token,true,env,now+300_001)).toEqual({allowed:false});
 const first=verifyRemoteAccess(grant.token,true,env,now+1);
 expect(first.session).toMatch(/^session_/);
 expect(verifyRemoteAccess(grant.token,true,env,now+2)).toEqual({allowed:false});
 expect(verifyRemoteAccess(first.session,false,env,now+2)).toEqual({allowed:true});
 expect(verifyRemoteAccess(first.session,false,env,now+8*3_600_000+2)).toEqual({allowed:false});
 expect(listRemoteAccessGrants(env)[0]).toHaveProperty("sessionExpiresAt");
 revokeRemoteAccessGrant(grant.id,env);
 expect(verifyRemoteAccess(first.session,false,env,now+2)).toEqual({allowed:false});
}));
