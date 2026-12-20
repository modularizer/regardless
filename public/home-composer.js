/** A single composer for typed and spoken questions; answers stay on Home. */
export function mountHomeComposer(locate, showInline) {
  const viewport = window.visualViewport;
  const fitViewport = () => {
    if (!viewport || viewport.scale !== 1) return;
    document.body.style.setProperty("--home-viewport", Math.round(viewport.height) + "px");
  };
  viewport?.addEventListener("resize", fitViewport);
  fitViewport();
  const get = (id) => document.getElementById(id);
  const form = get("home-composer");
  const field = get("home-question");
  const mic = get("home-dictate");
  const status = get("home-dictation-status");
  const panel = get("home-answer");
  const frame = get("home-answer-frame");
  let ready = false,
    pending;
  function send() {
    if (!ready || !pending) return;
    frame.contentWindow.postMessage(pending, location.origin);
    pending = null;
  }
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin || event.source !== frame.contentWindow) return;
    if (event.data?.type === "regardless-home-ready") {
      ready = true;
      send();
    }
  });
  function dismiss() {
    panel.hidden = true;
    if (ready) frame.contentWindow.postMessage({ type: "regardless-home-dismiss" }, location.origin);
    pending = null;
  }
  function ask(question) {
    const text = question.trim().slice(0, 240);
    if (!text) return;
    if (showInline?.(text)) {
      dismiss();
      return;
    }
    panel.hidden = false;
    get("home-answer-title").textContent = text;
    pending = { type: "regardless-home-question", question: text, place: locate() };
    if (!frame.hasAttribute("src")) frame.src = "./ask.html?embed=home";
    send();
  }
  get("home-answer-close").addEventListener("click", () => {
    dismiss();
    field.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!field.value.trim()) return;
    ask(field.value);
    field.value = "";
  });
  const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (Recognition) {
    let active;
    mic.hidden = false;
    mic.addEventListener("click", () => {
      if (active) {
        active.stop();
        return;
      }
      const speech = new Recognition();
      active = speech;
      speech.lang = document.documentElement.lang || "en";
      speech.interimResults = true;
      let text = "",
        failed = false;
      mic.setAttribute("aria-pressed", "true");
      status.textContent = "Listening…";
      speech.onresult = (event) => {
        field.value = Array.from(event.results, (result) => result[0].transcript)
          .join(" ")
          .slice(0, 240);
        text = Array.from(event.results)
          .filter((result) => result.isFinal)
          .map((result) => result[0].transcript)
          .join(" ");
      };
      speech.onerror = () => {
        failed = true;
        status.textContent = "Mic unavailable. You can still type.";
      };
      speech.onend = () => {
        active = null;
        mic.setAttribute("aria-pressed", "false");
        if (!failed) status.textContent = "";
        if (text.trim() && !failed) {
          ask(text);
          field.value = "";
        }
      };
      try {
        speech.start();
      } catch {
        speech.onerror();
        speech.onend();
      }
    });
  }
  return {
    ask,
    prefill(question) {
      field.value = question;
      field.focus();
    },
  };
}
