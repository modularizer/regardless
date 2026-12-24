import {expect,test,vi} from "vitest";
import {trackShellUpdates} from "./pwa-update.js";

const current = "1".repeat(16), newer = "2".repeat(16);
const tick = ()=>new Promise(resolve=>setTimeout(resolve,0));
function fixture(revision) {
  const document = Object.assign(new EventTarget(),{visibilityState:"visible"});
  const window = Object.assign(new EventTarget(),{location:{reload:vi.fn()}});
  const values=new Map();
  const storage={getItem:key=>values.get(key),setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
  const registration={active:true,update:vi.fn(async()=>{})};
  class Channel {
    constructor(){this.port1={close:()=>{}};this.port2={deliver:data=>queueMicrotask(()=>this.port1.onmessage?.({data}))};}
  }
  const controller = v=>Object.assign(new EventTarget(),{state:"activated",postMessage:(_request,[port])=>port.deliver({type:"regardless:release",revision:v})});
  const worker=Object.assign(new EventTarget(),{controller:controller(revision),register:vi.fn(async()=>registration)});
  const start=()=>trackShellUpdates({worker,document,window,storage,MessageChannel:Channel,release:current,workerUrl:"/regardless-sw.js",scope:"/"});
  const change=v=>{worker.controller=controller(v);worker.dispatchEvent(new Event("controllerchange"));};
  return {document,window,worker,storage,registration,start,change};
}

test("reloads an untouched controlled document once if its version differs",async()=>{
  const f=fixture(newer);
  await f.start();await tick();
  expect(f.window.location.reload).toHaveBeenCalledOnce();
  expect(f.worker.register).toHaveBeenCalledWith("/regardless-sw.js",{scope:"/",updateViaCache:"none"});
  f.change(newer);await tick();
  expect(f.window.location.reload).toHaveBeenCalledOnce();
});

test("does not discard user work and rechecks when the browser returns online",async()=>{
  const f=fixture(current);await f.start();await tick();
  // A real trusted event is covered by the Chromium interaction test.
  const event=new Event("input");Object.defineProperty(event,"isTrusted",{value:true});
  f.document.dispatchEvent(event);
  f.change(newer);await tick();
  expect(f.window.location.reload).not.toHaveBeenCalled();
  f.window.dispatchEvent(new Event("online"));await tick();
  expect(f.registration.update).toHaveBeenCalledTimes(2);
});

test("does not loop when a CDN keeps returning older HTML",async()=>{
  const f=fixture(newer);
  f.storage.setItem("regardless.shell-reload",current+":"+newer);
  await f.start();await tick();
  expect(f.window.location.reload).not.toHaveBeenCalled();
});

test("defers an untouched hidden document until it becomes visible",async()=>{
  const f=fixture(newer);f.document.visibilityState="hidden";
  await f.start();await tick();
  expect(f.window.location.reload).not.toHaveBeenCalled();
  f.document.visibilityState="visible";f.document.dispatchEvent(new Event("visibilitychange"));await tick();
  expect(f.window.location.reload).toHaveBeenCalledOnce();
});
