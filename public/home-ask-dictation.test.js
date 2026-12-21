import {afterEach,expect,it,vi} from "vitest";
import {bindWeatherDictation} from "./home-ask-dictation.js";
import {askPromptText,validAskPrompt} from "./home-ask-language.js";
const response=(text,isFinal=false)=>Object.assign([{transcript:text}],{isFinal});
function fixture(base="",{nav={},local,install}={}) {
 const passes=[];
 class Speech {
  constructor(){passes.push(this);}
  start(track){this.track=track;this.onstart();}
  stop(){}
  abort(){this.onend();}
 }
 if(local)Speech.available=async()=>local;
 if(install)Speech.install=install;
 const input=new EventTarget();
 input.value=base;
 const mic={dataset:{},setAttribute:vi.fn(),querySelectorAll:()=>[]};
 const win={SpeechRecognition:Speech,Event,addEventListener:vi.fn()};
 const status=vi.fn();
 return {mic,input,status,passes,dictation:bindWeatherDictation({input,mic,status,win,nav:{language:"en-US",...nav}})};
}
afterEach(()=>vi.useRealTimers());
it("renders interim words, accepts corrections, and preserves all results when Chrome ends a pass",()=>{
 vi.useFakeTimers();
 const {mic,input,passes,dictation}=fixture("Weather:");
 mic.onclick();
 expect(passes[0]).toMatchObject({continuous:true,interimResults:true});
 passes[0].onresult({results:[response("how many snow")]});
 expect(input.value).toBe("Weather: how many snow");
 passes[0].onresult({results:[response("how many snowfall days",true),response("this fear")]});
 expect(input.value).toBe("Weather: how many snowfall days this fear");
 passes[0].onresult({results:[response("how many snowfall days",true),response("this year",true)]});
 passes[0].onend();
 vi.advanceTimersByTime(160);
 expect(passes).toHaveLength(2);
 passes[1].onresult({results:[response("in Bend")]});
 expect(input.value).toBe("Weather: how many snowfall days this year in Bend");
 expect(dictation.takeDictation()).toBe(true);
 expect(dictation.takeDictation()).toBe(false);
 dictation.stop();
 expect(mic.dataset.dictation).toBe("idle");
 passes[1].onresult({results:[response("must not appear")]});
 expect(input.value).not.toContain("must not appear");
});
it("keeps the draft on a manual stop and never retries a blocked microphone",()=>{
 vi.useFakeTimers();
 const {mic,input,status,passes,dictation}=fixture();
 mic.onclick();
 passes[0].onresult({results:[response("Sunset")]});
 mic.onclick();
 passes[0].onresult({results:[response("Sunset tomorrow",true)]});
 passes[0].onend();
 vi.advanceTimersByTime(2000);
 expect(input.value).toBe("Sunset tomorrow");
 expect(mic.dataset.dictation).toBe("idle");
 expect(dictation.takeDictation()).toBe(true);
 mic.onclick();
 passes[1].onerror({error:"not-allowed"});
 passes[1].onend();
 vi.advanceTimersByTime(2000);
 expect(status.mock.lastCall[0]).toContain("Microphone access is blocked");
 expect(passes).toHaveLength(2);
});
it("allows the exact dictation marker in addition to a full-length draft",()=>{
 expect(askPromptText("Bend weather?",true)).toBe("*dictation*: Bend weather?");
 expect(askPromptText("Bend weather?",false)).toBe("Bend weather?");
 expect(validAskPrompt(askPromptText("x".repeat(600),true))).toBe(true);
 expect(validAskPrompt("x".repeat(601))).toBe(false);
 expect(validAskPrompt("*dictation*: ")).toBe(false);
});

it("shares one acquired microphone track with the recognizer and reuses it across speech passes",async()=>{
 vi.useFakeTimers();
 const track={stop:vi.fn()};
 const getUserMedia=vi.fn(async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]}));
 const {mic,input,passes,dictation}=fixture("",{local:"available",nav:{mediaDevices:{getUserMedia}}});
 await Promise.resolve();
 mic.onclick();
 await vi.advanceTimersByTimeAsync(0);
 expect(passes[0]).toMatchObject({track,processLocally:true});
 passes[0].onresult({results:[response("what is",true)]});
 passes[0].onend();
 await vi.advanceTimersByTimeAsync(160);
 expect(passes[1].track).toBe(track);
 expect(getUserMedia).toHaveBeenCalledTimes(1);
 passes[1].onresult({results:[response("the snow forecast",true)]});
 expect(input.value).toBe("what is the snow forecast");
 dictation.stop();
 expect(track.stop).toHaveBeenCalledTimes(1);
});

it("releases the waveform track before trying the browser's default mic if direct routing fails",async()=>{
 vi.useFakeTimers();
 const track={stop:vi.fn()};
 const {mic,passes,dictation}=fixture("",{nav:{mediaDevices:{getUserMedia:async()=>({getAudioTracks:()=>[track],getTracks:()=>[track]})}}});
 mic.onclick();
 await vi.advanceTimersByTimeAsync(0);
 passes[0].onerror({error:"audio-capture"});
 passes[0].onend();
 expect(track.stop).toHaveBeenCalledTimes(1);
 await vi.advanceTimersByTimeAsync(500);
 expect(passes[1].track).toBeUndefined();
 dictation.stop();
});

it("offers local language installation on service failure and waits for a separate tap",async()=>{
 vi.useFakeTimers();
 const install=vi.fn(async()=>true);
 const {mic,passes,status}=fixture("",{local:"downloadable",install});
 mic.onclick();
 passes[0].onerror({error:"network"});
 passes[0].onend();
 await vi.advanceTimersByTimeAsync(0);
 expect(status.mock.lastCall[0]).toContain("Tap the mic to download on-device dictation");
 expect(install).not.toHaveBeenCalled();
 mic.onclick();
 await vi.advanceTimersByTimeAsync(0);
 expect(install).toHaveBeenCalledWith({langs:["en-US"],processLocally:true,quality:"dictation"});
 expect(status.mock.lastCall[0]).toContain("Speech pack ready");
});

it("starts Android speech on the tap without allocating a competing waveform microphone",()=>{
 vi.useFakeTimers();
 const getUserMedia=vi.fn();
 const {mic,input,passes,status,dictation}=fixture("Weather:",{nav:{userAgent:"Mozilla/5.0 (Linux; Android 16)",mediaDevices:{getUserMedia}}});
 mic.onclick();
 expect(getUserMedia).not.toHaveBeenCalled();
 expect(passes[0]).toMatchObject({track:undefined,continuous:false,interimResults:true});
 passes[0].onresult({results:[response("snow tomorrow",true)]});
 passes[0].onend();
 vi.advanceTimersByTime(160);
 passes[1].onresult({results:[response("after 6am",true)]});
 expect(input.value).toBe("Weather: snow tomorrow after 6am");
 dictation.stop();
 mic.onclick();
 passes[2].onsoundstart();
 mic.onclick();
 passes[2].onend();
 expect(status.mock.lastCall[0]).toContain("Try the microphone on your keyboard");
 expect(input.value).toBe("Weather: snow tomorrow after 6am");
});
