const tailInset = 12;

/** Offsets measured in one transcript's scroll coordinates, not the page. */
export function weatherAnswerScroll({questionTop, answerTop, answerBottom, contentBottom, height}) {
  // If the card itself is taller than the viewport, show its beginning and
  // let the reader scroll through it instead of dropping them at its end.
  const fit = Math.min(answerTop,answerBottom + tailInset - height);
  const top = Math.max(0, Math.ceil(questionTop), Math.ceil(fit));
  const padding = Math.max(tailInset, Math.ceil(top + height - contentBottom));
  return {top, padding};
}

export function createWeatherAnswerScroll(history) {
  let active, frame;
  const observer=new ResizeObserver(schedule);
  function schedule() {
    if (!active || frame!==undefined) return;
    frame=requestAnimationFrame(()=>{
      frame=undefined;
      align();
    });
  }
  function align() {
    if (!active || history.hidden || !history.clientHeight) return;
    const {question,result}=active;
    if (!history.contains(question) || !history.contains(result)) { reset(); return; }
    const top=history.getBoundingClientRect().top+history.clientTop;
    const offset=history.scrollTop-top;
    const subject=question.getBoundingClientRect(),answer=result.getBoundingClientRect();
    const last=history.lastElementChild.getBoundingClientRect();
    const position=weatherAnswerScroll({
      questionTop:subject.top+offset,answerTop:answer.top+offset,answerBottom:answer.bottom+offset,
      contentBottom:last.bottom+offset,height:history.clientHeight,
    });
    const padding=position.padding+"px";
    if(history.style.getPropertyValue("--ask-answer-tail")!==padding)
      history.style.setProperty("--ask-answer-tail",padding);
    history.scrollTop=position.top;
  }
  function stopFollowing() {
    active=undefined;
    observer.disconnect();
    if (frame!==undefined) cancelAnimationFrame(frame);
    frame=undefined;
  }
  function reset() {
    stopFollowing();
    history.style.removeProperty("--ask-answer-tail");
    history.classList.remove("home-ask-answer-focused");
  }
  history.addEventListener("wheel",stopFollowing,{passive:true});
  history.addEventListener("touchmove",stopFollowing,{passive:true});
  history.addEventListener("keydown", event=>{
    if(["ArrowUp","ArrowDown","PageUp","PageDown","Home","End"," "].includes(event.key))
      stopFollowing();
  });
  return {
    reset,
    focus(question,result,weather) {
      if (!question || !result) return false;
      stopFollowing();
      active={question,result};
      history.classList.add("home-ask-answer-focused");
      for (const element of new Set([history,question,result,weather].filter(Boolean))) observer.observe(element);
      align();
      schedule();
      return true;
    },
  };
}
