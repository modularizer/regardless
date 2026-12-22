const MAX_DRAFT = 600;
const joinWords=(...parts)=>parts.map(part=>String(part??"").trim()).filter(Boolean).join(" ");
const errorText={
  "not-allowed":"Allow microphone access to dictate.",
  "service-not-allowed":"Speech recognition is blocked in this browser.",
  "audio-capture":"Microphone unavailable.",
  "language-not-supported":"Dictation isn’t available in this language.",
  network:"Speech service unavailable. Try the keyboard mic.",
};

function stopTracks(stream) {
  for(const track of stream?.getTracks?.() ?? [])track.stop();
}

/** A local audio meter. It doesn’t record, upload, or play microphone audio. */
function startMeter(win,audio,stream,onLevels,stillOpen) {
  if(!audio || !win.requestAnimationFrame)return null;
  let source, analyser, raf, closed=false;
  const cleanup=()=>{
    if(closed)return;
    closed=true;
    if(raf!==undefined)win.cancelAnimationFrame(raf);
    source?.disconnect();
    onLevels(null);
  };
  try {
    source=audio.createMediaStreamSource(stream);
    analyser=audio.createAnalyser();
    analyser.fftSize=512;
    source.connect(analyser);
    const samples=new Uint8Array(analyser.fftSize);
    const levels=[0,0,0,0,0];
    let last=0;
    const frame=(time)=>{
      if(closed || !stillOpen()){cleanup();return;}
      if(!last || time-last>=45) {
        last=time;
        analyser.getByteTimeDomainData(samples);
        for(let bar=0;bar<levels.length;bar++){
          const from=Math.floor(bar*samples.length/levels.length), to=Math.floor((bar+1)*samples.length/levels.length);
          let sum=0;
          for(let j=from;j<to;j++)sum+=((samples[j]-128)/128)**2;
          const power=Math.min(1,Math.max(0,(Math.sqrt(sum/(to-from))-.008)*4.2));
          levels[bar]=power>=levels[bar] ? power : Math.max(power,levels[bar]*.68);
        }
        onLevels(levels);
      }
      raf=win.requestAnimationFrame(frame);
    };
    raf=win.requestAnimationFrame(frame);
    return cleanup;
  } catch { cleanup(); return null; }
}

/** Continuous dictation in the normal, editable composer. It never sends a message. */
export function bindWeatherDictation({input,mic,win=window,nav=navigator}) {
  const Speech=win.SpeechRecognition ?? win.webkitSpeechRecognition;
  mic.hidden=!Speech;
  // Mobile speech engines own the mic; do not start a competing capture.
  const mobile=nav.userAgentData?.mobile===true || /Android|iPhone|iPad|iPod/i.test(nav.userAgent ?? "") || (nav.platform==="MacIntel" && nav.maxTouchPoints>1);
  const bars=[...mic.querySelectorAll("[data-ask-wave] i")];
  let run=null, synthetic=false, dictatedDraft=false, offerInstall=false, localState;
  const lang=nav.language || "en-US";
  const localOptions={langs:[lang],processLocally:true,quality:"dictation"};
  const notice=win.document?.createElement("div");
  if(notice){
    notice.hidden=true;
    notice.className="home-ask-dictation-notice";
    notice.setAttribute("role","status");
    mic.closest?.("form")?.before(notice);
  }
  function report(text){
    if(notice){notice.hidden=!text;notice.textContent=text;}
  }
  async function refreshLocal(){
    try {
      if(typeof Speech?.available==="function")localState=await Speech.available(localOptions);
    } catch {}
    return localState;
  }
  function ui(state) {
    const active=state==="starting" || state==="listening" || state==="finishing";
    const label=active ? "Stop dictation" : state==="installing" ? "Downloading on-device dictation" :
      offerInstall ? "Download on-device dictation" : "Dictate";
    mic.dataset.dictation=state;
    mic.disabled=state==="installing";
    mic.setAttribute("aria-pressed",String(active));
    mic.setAttribute("aria-label",label);
    mic.title=label;
  }
  function setDraft(current,recognized) {
    if(run!==current)return;
    const next=joinWords(current.base,current.kept,recognized).slice(0,MAX_DRAFT);
    if(current.kept || recognized)dictatedDraft=true;
    if(input.value===next)return;
    input.value=next;
    // Keep the latest words in view but don’t move focus away from the mic.
    input.setSelectionRange?.(next.length,next.length);
    synthetic=true;
    try { input.dispatchEvent(new win.Event("input",{bubbles:true})); }
    finally { synthetic=false; }
  }
  function releaseMeter(current) {
    current.meterOpen=false;
    current.closeMeter?.();
    current.closeMeter=null;
    stopTracks(current.stream);
    current.stream=null;
    current.track=null;
    void current.audio?.close()?.catch(()=>{});
    current.audio=null;
    delete mic.dataset.wave;
    for(const bar of bars)bar.style.removeProperty("--ask-level");
  }
  function stop(current,{discardLate=false,message=""}={}) {
    if(!current || run!==current)return;
    clearTimeout(current.restart);
    clearTimeout(current.finishTimer);
    clearTimeout(current.startup);
    clearTimeout(current.noText);
    current.stopping=true;
    function finish() {
      if(run!==current)return;
      releaseMeter(current);
      clearTimeout(current.finishTimer);
      run=null;
      ui("idle");
      report(message);
    }
    if(discardLate) {
      finish();
      try { current.speech?.abort(); } catch {}
      return;
    }
    if(!current.speech){finish();return;}
    ui("finishing");
    current.finish=finish;
    current.finishTimer=setTimeout(()=>{
      finish();
      try { current.speech?.abort(); } catch {}
    },1300);
    try { current.speech.stop(); } catch { finish(); }
  }
  function startPass(current) {
    if(run!==current || current.stopping)return;
    let speech;
    let finalText="", interimText="", hadSpeech=false, networkError=false, lastError="";
    try {
      speech=new Speech();
      current.speech=speech;
      speech.lang=lang;
      if(current.local)speech.processLocally=true;
      // Join the mobile engine’s single-utterance passes in our editable draft.
      speech.continuous=!mobile;
      speech.interimResults=true;
      speech.maxAlternatives=1;
      const live=()=>run===current && current.speech===speech;
      speech.onstart=()=>{
        if(!live() || current.stopping)return;
        clearTimeout(current.startup);
        ui("listening");
      };
      speech.onsoundstart=()=>{if(live())current.heardAudio=true;};
      speech.onresult=event=>{
        if(!live())return;
        const confirmed=[], pending=[];
        // results is the complete current pass: the browser can revise or remove interim words.
        for(const result of Array.from(event.results ?? [])){
          const text=result?.[0]?.transcript;
          if(typeof text==="string" && text.trim())(result.isFinal ? confirmed : pending).push(text);
        }
        finalText=joinWords(...confirmed);
        interimText=joinWords(...pending);
        if(finalText || interimText){
          hadSpeech=true;
          current.hasText=true;
          clearTimeout(current.startup);
          clearTimeout(current.noText);
          current.emptyPasses=0;
          current.networkRetries=0;
        }
        setDraft(current,joinWords(finalText,interimText));
        if(input.value.length>=MAX_DRAFT)stop(current,{discardLate:true,message:"Draft limit reached."});
      };
      speech.onerror=event=>{
        if(!live() || current.stopping)return;
        lastError=event?.error ?? "";
        if(lastError==="no-speech" || lastError==="aborted")return;
        if(lastError==="audio-capture" && current.track){
          // Some engines expose the audio-track overload but cannot consume this track.
          // Release our capture before retrying the browser's implicit microphone.
          releaseMeter(current);
          return;
        }
        if(!current.local && (lastError==="network" || lastError==="service-not-allowed")){
          networkError=true;
          current.networkRetries++;
          return;
        }
        stop(current,{discardLate:true,message:errorText[lastError] ?? "Speech recognition failed. Try the keyboard mic."});
      };
      speech.onend=()=>{
        if(!live())return;
        clearTimeout(current.startup);
        current.speech=null;
        if(current.stopping){current.finish?.();return;}
        current.kept=joinWords(current.kept,finalText,interimText);
        setDraft(current,"");
        if(!hadSpeech)current.emptyPasses++;
        // Browsers can end a continuous recognizer after a pause; don’t end the user's session.
        ui("listening");
        if(networkError) {
          void refreshLocal().then(state=>{
            if(run!==current || current.stopping)return;
            if(state==="available"){
              current.local=true;
              current.restart=setTimeout(()=>startPass(current),100);
            } else if(state==="downloadable" && typeof Speech.install==="function"){
              offerInstall=true;
              stop(current,{discardLate:true,message:"Tap the mic to download offline dictation."});
            } else if(current.networkRetries<=3 && lastError!=="service-not-allowed"){
              current.restart=setTimeout(()=>startPass(current),1500*current.networkRetries);
            } else {
              stop(current,{discardLate:true,message:errorText[lastError] ?? errorText.network});
            }
          });
          return;
        }
        current.restart=setTimeout(()=>startPass(current),hadSpeech ? 100 : Math.min(1600,240+current.emptyPasses*160));
      };
      current.startup=setTimeout(()=>{
        if(live() && !current.stopping)stop(current,{discardLate:true,
          message:"Speech recognition didn’t start. Try the keyboard mic."});
      },12000);
      if(current.track){
        try { speech.start(current.track); }
        catch {
          releaseMeter(current);
          speech.start();
        }
      } else speech.start();
    } catch {
      stop(current,{discardLate:true,message:"Speech recognition didn’t start. Try the keyboard mic."});
    }
  }
  if(Speech) {
    ui("idle");
    mic.onclick=()=>{
      if(run) {
        if(!run.stopping)stop(run);
        return;
      }
      if(offerInstall) {
        offerInstall=false;
        ui("installing");
        report("");
        void Promise.resolve().then(()=>Speech.install(localOptions)).then(installed=>{
          if(installed)localState="available";
          ui("idle");
          if(!installed)report("Couldn’t download offline dictation.");
        }).catch(()=>{
          ui("idle");
          report("Couldn’t download offline dictation.");
        });
        return;
      }
      const current={base:input.value,kept:"",speech:null,emptyPasses:0,networkRetries:0,meterOpen:true,
        stopping:false,local:localState==="available",heardAudio:false,hasText:false};
      run=current;
      ui("starting");
      report("");
      current.noText=setTimeout(()=>{
        if(run===current && !current.stopping && !current.hasText)stop(current,{discardLate:true,
          message:current.heardAudio ? "No words recognized. Try the keyboard mic." : "No speech detected."});
      },30000);
      // Some Chromium builds expose the API but don't provide the on-device
      // speech service. Only probe after intent to dictate, never on page load.
      const local=typeof Speech.available==="function" && localState===undefined ? refreshLocal() : null;
      const startRequested=()=>{
        if(!local){startPass(current);return;}
        const timeout=setTimeout(()=>{if(!current.speech)startPass(current);},350);
        void local.then(()=>{
          if(current.speech || run!==current || current.stopping)return;
          clearTimeout(timeout);
          current.local=localState==="available";
          startPass(current);
        });
      };
      if(mobile || !nav.mediaDevices?.getUserMedia){startRequested();return;}
      const Audio=win.AudioContext ?? win.webkitAudioContext;
      if(Audio)try {
        current.audio=new Audio();
        void current.audio.resume()?.catch(()=>{});
      } catch {}
      // The waveform and recognizer use the same explicitly acquired track.
      void nav.mediaDevices.getUserMedia({audio:true}).then(stream=>{
        if(run!==current || current.stopping){stopTracks(stream);return;}
        current.stream=stream;
        current.track=stream.getAudioTracks()[0];
        if(!current.track){
          stop(current,{discardLate:true,message:errorText["audio-capture"]});
          return;
        }
        current.closeMeter=startMeter(win,current.audio,stream,levels=>{
          if(run!==current || !current.meterOpen)return;
          if(levels){mic.dataset.wave="live"; if(levels.some(n=>n>.06))current.heardAudio=true;}
          else delete mic.dataset.wave;
          bars.forEach((bar,i)=>bar.style.setProperty("--ask-level",String(levels?.[i] ?? 0)));
        },()=>run===current && current.meterOpen);
        startRequested();
      }).catch(error=>{
        if(run!==current)return;
        stop(current,{discardLate:true,message:error?.name==="NotAllowedError" ? errorText["not-allowed"] : errorText["audio-capture"]});
      });
    };
    input.addEventListener("input",()=>{
      if(synthetic)return;
      if(!input.value.trim())dictatedDraft=false;
      if(run)stop(run,{discardLate:true});
      else if(notice && !notice.hidden)report("");
    });
    win.addEventListener("pagehide",()=>stop(run,{discardLate:true,message:""}));
  }
  return {
    takeDictation(){const wasDictated=dictatedDraft;dictatedDraft=false;return wasDictated;},
    stop(){
      dictatedDraft=false;
      if(run)stop(run,{discardLate:true,message:""});
      else if(notice && !notice.hidden)report("");
    },
  };
}
