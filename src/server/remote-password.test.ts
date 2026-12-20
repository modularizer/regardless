import { expect,it } from "vitest";
import type { IncomingMessage } from "node:http";
import { hashAdminPassword } from "./admin-password.js";
import { allowedRemotePassword,directLoopbackPeer,presentedRemotePassword } from "./remote-password.js";

it("bypasses only a direct loopback connection, even when remote clients forge local headers",()=>{
 const request=(remoteAddress:string,headers:IncomingMessage["headers"])=>({socket:{remoteAddress},headers} as IncomingMessage);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"localhost:3000"}))).toBe(true);
 expect(directLoopbackPeer(request("::ffff:127.0.0.1",{host:"[::1]:3000"}))).toBe(true);
 expect(directLoopbackPeer(request("192.168.1.4",{host:"localhost:3000"}))).toBe(false);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"regardless.example"}))).toBe(false);
 expect(directLoopbackPeer(request("127.0.0.1",{host:"localhost","x-forwarded-for":"127.0.0.1"}))).toBe(false);
});
it("requires the configured password and preserves bearer authentication separately",async()=>{
 const password="rain on a tin roof";
 const env={REGARDLESS_ADMIN_PASSWORD_HASH:await hashAdminPassword(password)};
 const headers={authorization:"Bearer example","x-regardless-password":password};
 expect(presentedRemotePassword({authorization:"Basic "+Buffer.from("owner:"+password).toString("base64")})).toBe(password);
 expect(await allowedRemotePassword(headers,{})).toBe(false);
 expect(await allowedRemotePassword({authorization:headers.authorization},env)).toBe(false);
 expect(await Promise.all([allowedRemotePassword(headers,env),allowedRemotePassword(headers,env)])).toEqual([true,true]);
 expect(await allowedRemotePassword({...headers,"x-regardless-password":"drizzle in summer"},env)).toBe(false);
 expect(await allowedRemotePassword(headers,{REGARDLESS_ADMIN_PASSWORD_HASH:"changed"})).toBe(false);
});
