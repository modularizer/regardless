import { type IncomingMessage,type ServerResponse } from "node:http";
import { isIPv4 } from "node:net";
import { remoteAccessConfigured,verifyRemoteAccess } from "./remote-access-grants.js";

function loopback(value: string | undefined): boolean {
  if (value === "::1") return true;
  const ipv4 = value?.replace(/^::ffff:/i, "");
  return !!ipv4 && isIPv4(ipv4) && ipv4.startsWith("127.");
}

/** Forwarded headers can remove trust, never confer it. Require a local peer AND a local Host. */
export function directLoopbackPeer(req: Pick<IncomingMessage, "socket" | "headers">): boolean {
  if (!loopback(req.socket.remoteAddress)) return false;
  if (
    ["forwarded", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "cf-connecting-ip", "true-client-ip"].some(
      (name) => req.headers[name] !== undefined,
    )
  )
    return false;
  const host = req.headers.host || "";
  const standalone = /^(localhost|\[::1\]|127\.\d{1,3}\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$/i.exec(host)?.[1]?.toLowerCase();
  return standalone === "localhost" || standalone === "[::1]" || loopback(standalone);
}

export function presentedRemotePassword(headers:IncomingMessage["headers"]):string|undefined {
  const header=headers["x-regardless-access"]??headers["x-regardless-password"];
  if(typeof header==="string")return header;
  if(header!==undefined)return undefined;
  const basic=/^Basic ([a-z0-9+/]{1,800}={0,2})$/i.exec(headers.authorization??"")?.[1];
  if(!basic)return undefined;
  const decoded=Buffer.from(basic,"base64").toString("utf8");
  const separator=decoded.indexOf(":");
  return separator<0 ? undefined : decoded.slice(separator+1);
}

const cookieName="__Host-regardless-remote";
export function requestRemoteAccess(headers:IncomingMessage["headers"],redeem=false,allowCookie=false){
  const cookie=allowCookie ? headers.cookie?.split(";").map(part=>part.trim())
    .find(part=>part.startsWith(cookieName+"="))?.slice(cookieName.length+1) : undefined;
  if(cookie && verifyRemoteAccess(cookie).allowed)return {allowed:true};
  return verifyRemoteAccess(presentedRemotePassword(headers),redeem);
}

export function requirePasswordOutsideLoopback(req:IncomingMessage,res:ServerResponse,next:()=>void) {
  if(directLoopbackPeer(req)){next();return;}
  try {
    const access=requestRemoteAccess(req.headers,true,true);
    if(access.allowed){
      if(access.session)res.setHeader("Set-Cookie",cookieName+"="+access.session+"; Path=/; Max-Age=28800; Secure; HttpOnly; SameSite=Lax");
      res.setHeader("Cache-Control","no-store");
      next();
      return;
    }
    const configured=remoteAccessConfigured();
    res.writeHead(configured ? 401 : 403,{
      "Cache-Control":"no-store","Content-Type":"application/json",
      ...(configured ? {"WWW-Authenticate":'Basic realm="Regardless access", charset="UTF-8"'} : {}),
    });
    res.end(JSON.stringify({error:configured ? "Enter an access password or one-time code from the host administrator." :
      "Remote access is not configured. Start the host and use /access in the local admin browser."}));
  } catch {if(!res.destroyed){res.writeHead(503,{"Cache-Control":"no-store"});res.end();}}
}
