import {describe,expect,it} from "vitest";
import {weatherAnswerScroll} from "./home-ask-answer-scroll.js";

describe("mobile research result framing",()=>{
  it("allows the question to reach the top even when the result is short",()=>{
    expect(weatherAnswerScroll({questionTop:600.6,answerTop:760,answerBottom:900,contentBottom:900,height:720}))
      .toEqual({top:601,padding:421});
  });
  it("scrolls lower than the question when needed to keep the answer whole",()=>{
    expect(weatherAnswerScroll({questionTop:600,answerTop:900,answerBottom:1250,contentBottom:1250,height:500}))
      .toEqual({top:762,padding:12});
  });
  it("keeps the beginning visible when the answer itself cannot fit",()=>{
    expect(weatherAnswerScroll({questionTop:600,answerTop:900,answerBottom:1650,contentBottom:1650,height:500}))
      .toEqual({top:900,padding:12});
  });
  it("does not add scroll room when newer content already supplies it",()=>{
    expect(weatherAnswerScroll({questionTop:600,answerTop:760,answerBottom:900,contentBottom:1500,height:720}))
      .toEqual({top:600,padding:12});
  });
});
