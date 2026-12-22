import { describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { ensureRemoteAccessSecret, remoteAccessSecretName as key } from "./remote-access-secret.mjs";
import { readHostEnv } from "./host-env.mjs";

function testRoot(run) {
  const root=mkdtempSync(join(tmpdir(),"regardless-remote-secret-"));
  try { run(root,join(root,".env")); }
  finally { rmSync(root,{recursive:true,force:true}); }
}
describe("server-only remote access secret provisioner",()=>{
  it("creates a private canonical 32-byte key and never changes it",()=>testRoot((root,file)=>{
    expect(ensureRemoteAccessSecret(root,{})).toBe(true);
    const contents=readFileSync(file,"utf8"), secret=readHostEnv(file)[key];
    expect(statSync(file).mode&0o777).toBe(0o600);
    expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(secret,"base64url")).toHaveLength(32);
    expect(ensureRemoteAccessSecret(root,{})).toBe(false);
    expect(readFileSync(file,"utf8")).toBe(contents);
  }));
  it("preserves other settings, newline style and an existing private mode",()=>testRoot((root,file)=>{
    const existing="# Weather settings\r\nPORT=3000\r\n";
    writeFileSync(file,existing,{mode:0o600});
    chmodSync(file,0o400);
    expect(ensureRemoteAccessSecret(root,{})).toBe(true);
    expect(statSync(file).mode&0o777).toBe(0o400);
    expect(readFileSync(file,"utf8")).toMatch(new RegExp("^"+existing+key+"=[A-Za-z0-9_-]{43}\\r\\n$"));
  }));
  it("removes group and other permissions when writing a new key into a public-mode file",()=>testRoot((root,file)=>{
    writeFileSync(file,"PORT=3000",{mode:0o644});
    chmodSync(file,0o644);
    expect(ensureRemoteAccessSecret(root,{})).toBe(true);
    expect(statSync(file).mode&0o777).toBe(0o600);
    expect(readHostEnv(file).PORT).toBe("3000");
  }));
  it("honors an explicit valid env override without touching a questionable file",()=>testRoot((root,file)=>{
    const target=join(root,"other");
    writeFileSync(target,"PORT=3000\n");
    symlinkSync(target,file);
    expect(ensureRemoteAccessSecret(root,{[key]:randomBytes(32).toString("base64url")})).toBe(false);
    expect(()=>ensureRemoteAccessSecret(root,{})).toThrow();
    expect(readFileSync(target,"utf8")).toBe("PORT=3000\n");
  }));
  it("does not rotate invalid existing settings or overwrite a locked file",()=>testRoot((root,file)=>{
    const contents=key+"=invalid\n";
    writeFileSync(file,contents);
    expect(()=>ensureRemoteAccessSecret(root,{})).toThrow("Invalid remote access secret in .env.");
    expect(readFileSync(file,"utf8")).toBe(contents);
    writeFileSync(join(root,".env.admin-lock"),"another configuration writer");
    expect(()=>ensureRemoteAccessSecret(root,{})).toThrow();
    expect(readFileSync(file,"utf8")).toBe(contents);
  }));
});
