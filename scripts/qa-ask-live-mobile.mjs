// No interception, provider fixtures, synthetic results, or clock overrides.
// Exits nonzero if the live site's answers are missing, unclear, or failed.
import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {pathToFileURL} from "node:url";
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE ? pathToFileURL(process.env.PLAYWRIGHT_MODULE) : "playwright");
const site=new URL(process.env.ASK_LIVE_URL ?? "https://regardless.torinhalsted.com/in/bend/oregon");
const directory=process.env.ASK_LIVE_SCREENSHOTS ?? "/tmp/regardless-ask-live-mobile";
const width=390, height=844;
await mkdir(directory,{recursive:true});
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH,
  args:["--disable-gpu","--disable-webgl"],
  ...(process.env.ASK_TEST_PROXY ? {proxy:{server:process.env.ASK_TEST_PROXY,bypass:"127.0.0.1,localhost"}} : {})});
const ctx=await browser.newContext({viewport:{width,height},screen:{width,height},deviceScaleFactor:1,serviceWorkers:"block",isMobile:true,hasTouch:true});
const page=await ctx.newPage();
page.setDefaultTimeout(12000);
const questions=[
  "How much colder will it be tomorrow at 7 am than at 2 pm, and what are the wind gusts at both hours?",
  "Between 6 pm and midnight tomorrow, when will snowfall be heaviest, and how much snow is forecast over those six hours?",
  "When was the last time we had three days in a row with measurable snowfall? Give the dates, each daily total, and the observing station.",
  "What was the coldest recorded overnight low here last winter (December 2025 through February 2026), and on what date? Use observations, not forecasts.",
  "Which day in the next seven days has the strongest forecast wind gust, and how much stronger is it than the second strongest day?",
];
const responses=[];
let providerCalls=0;
page.on("request",req=>{
  const {hostname,pathname}=new URL(req.url());
  if(req.method()==="POST" && hostname==="api.groq.com" && pathname.endsWith("/chat/completions"))providerCalls++;
});
const capture=async(name)=>{
  const size=await page.evaluate(()=>[window.innerWidth,window.innerHeight,matchMedia("(pointer: coarse)").matches]);
  assert.deepEqual(size,[width,height,true],"Not the expected touch/mobile layout");
  const png=await page.screenshot({path:directory+"/"+name+".png"});
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[width,height]);
};
try{
  await page.goto(site.href,{waitUntil:"domcontentloaded",timeout:45000});
  await page.getByRole("heading",{name:/^Bend(?:,|$)/}).waitFor({timeout:25000});
  const skip=page.getByRole("button",{name:"Skip tutorial"});
  if(await skip.isVisible()) await skip.click();
  const model=page.getByRole("button",{name:/Ask model:.*Groq/i});
  if(process.env.ASK_EXPECT_GROQ!=="0")await model.waitFor();
  const ask=page.getByRole("textbox",{name:"Ask about the weather"});
  const send=page.getByRole("button",{name:"Send",exact:true});
  const stop=page.getByRole("button",{name:"Stop search",exact:true});
  const turn=page.getByRole("region",{name:"Latest weather conversation"});
  const chat=page.getByRole("dialog",{name:"Weather chat"});
  for(const [i,question] of questions.entries()){
    const before=providerCalls;
    await ask.fill(question);
    await send.click();
    await stop.waitFor({timeout:2500}).catch(()=>{});
    const progressVisible=await stop.isVisible();
    if(progressVisible)await capture(String(i+1)+"-in-progress");
    await send.waitFor({timeout:95000});
    await capture(String(i+1)+"-result");
    const result=(await (await chat.isVisible() ? chat.locator("[data-role=ask]").last() : turn).innerText().catch(()=>page.locator("#home-ask-live").innerText())).trim();
    const failure= /couldn.t|rate.limit|didn.t tie|not available|what location|which place|choose a location/i.test(result.replace(question,""));
    responses.push({question,result,progressVisible,providerCalls:providerCalls-before,needsReview:failure || !result.replace(question,"").trim()});
    console.log(JSON.stringify(responses.at(-1)));
    const clear=await chat.isVisible() ? chat.getByRole("button",{name:"Clear chat and return to forecast"}) : page.getByRole("button",{name:"Clear chat and return to forecast"});
    if(await clear.isVisible())await clear.click();
  }
  assert(!responses.some(row=>row.needsReview),"One or more live answers failed");
} finally{
  await writeFile(directory+"/results.json",JSON.stringify({site:site.origin,viewport:[width,height],responses},null,2));
  await browser.close();
}
