import {describe,expect,it} from "vitest";
import {askLiveRelay,openAskLiveRelay} from "./ask-live-relay.js";
describe("live weather tab relay",()=>{
  it("scopes tools to the tab that started the run, and requires inspection of the exact target",async()=>{
    const sent:object[]=[];
    const relay=openAskLiveRelay(x=>sent.push(x))!;
    const other=openAskLiveRelay(()=>{})!;
    try {
      expect(askLiveRelay({key:"unrelated"})).toBeUndefined();
      expect(askLiveRelay({key:relay.key})).toBe(relay);
      const mark={tool:"annotate-ui",target:"date",date:"2026-12-19",effect:"circle"};
      expect(await relay.request(mark)).toMatchObject({status:"not-inspected"});
      expect(await relay.request({...mark,selector:"body"})).toMatchObject({status:"invalid-ui-request"});
      const lookup=relay.request({tool:"inspect-ui",target:"grid"});
      const event=sent.at(-1) as {id:string; request:unknown};
      expect(event.request).toEqual({tool:"inspect-ui",target:"grid"});
      expect(other.respond(event.id,{})).toBe(false);
      expect(relay.respond(event.id,{targets:["grid","date"],dates:["2026-12-19"],cells:[],secret:"not forwarded"})).toBe(true);
      expect(await lookup).toMatchObject({status:"found",dates:["2026-12-19"]});
      expect(await lookup).not.toHaveProperty("secret");
      expect(await relay.request({...mark,date:"2026-12-20"})).toMatchObject({status:"not-inspected"});
      const pending=relay.request(mark);
      const ack=sent.at(-1) as {id:string};
      expect(relay.respond(ack.id,{applied:true})).toBe(true);
      expect(await pending).toMatchObject({status:"applied"});
      expect(relay.respond(ack.id,{applied:true})).toBe(false);
    } finally { relay.close();other.close(); }
    expect(askLiveRelay({key:relay.key})).toBeUndefined();
  });
});

it("passes general JavaScript to the originating tab and expires the capability when the run ends",async()=>{
 const events:object[]=[];
 const relay=openAskLiveRelay(event=>events.push(event))!;
 const request=relay.request({tool:"dom-script",code:"return await dom.query('main');"});
 const event=events.at(-1) as {id:string;request:object};
 expect(event.request).toEqual({tool:"dom-script",code:"return await dom.query('main');"});
 expect(relay.respond(event.id,{status:"complete",changed:0,value:[{tag:"main"}]})).toBe(true);
 await expect(request).resolves.toMatchObject({status:"complete",value:[{tag:"main"}]});
 const stillWaiting=relay.request({tool:"dom-script",code:"return null;"});
 relay.close();
 await expect(stillWaiting).resolves.toMatchObject({status:"tab-closed"});
});
