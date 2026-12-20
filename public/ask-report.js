/** UI for a validated declarative report schema. No model-generated HTML, network, or execution. */
import { applyReportAppearance } from "./appearance.js";
import { reportIcon, reportIllustration } from "./report-art.js";

const create = (tag, cls, value) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (value !== undefined) el.textContent = String(value);
  return el;
};
function button(value, action, style = "report-action") {
  const el = create("button", style, value);
  el.type = "button";
  el.addEventListener("click", action);
  return el;
}
const bounded = (value, limit) => (typeof value === "string" ? value.trim().slice(0, limit) : "");
const fieldIcons = { choice: "check", scale: "thermometer", number: "ruler", text: "note" };
const photoLabel = ["Choice", "Scale", "Measurement", "Note"];
export function renderCustomReport(target, spec, { onSave } = {}) {
  const config = spec && typeof spec === "object" ? spec : {};
  const fields = [];
  const used = new Set();
  for (const raw of Array.isArray(config.fields) ? config.fields.slice(0, 20) : []) {
    if (!raw || typeof raw !== "object") continue;
    const { kind } = raw,
      id = bounded(raw.id, 64),
      label = bounded(raw.label, 140),
      unit = bounded(raw.unit, 40);
    if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id) || used.has(id) || !label || !["choice", "scale", "number", "text"].includes(kind)) continue;
    const options =
      kind === "choice" && Array.isArray(raw.options)
        ? [
            ...new Set(
              raw.options
                .slice(0, 12)
                .map((x) => bounded(x, 90))
                .filter(Boolean),
            ),
          ]
        : [];
    if (kind === "choice" && !options.length) continue;
    let min = Number.isFinite(raw.min) ? raw.min : undefined,
      max = Number.isFinite(raw.max) ? raw.max : undefined;
    if (kind === "scale") {
      min ??= 0;
      max ??= 10;
      if (max <= min || max - min > 1000) {
        min = 0;
        max = 10;
      }
    }
    if (kind === "number" && min !== undefined && max !== undefined && min > max) {
      [min, max] = [max, min];
    }
    used.add(id);
    fields.push({ id, label, kind, unit, min, max, options, art: raw.art, optionArt: raw.optionArt, required: raw.required === true });
  }
  const card = create("section", "report-instrument");
  applyReportAppearance(card, config.theme);
  const heading = create("header", "report-masthead");
  const mastArt = reportIllustration(config.art?.illustration);
  if (mastArt) {
    heading.classList.add("report-masthead-illustrated");
    heading.append(mastArt);
  }
  const kicker = create("div", "report-kicker");
  const badge = reportIcon(config.art?.icon);
  if (badge) kicker.append(badge);
  kicker.append(document.createTextNode("CUSTOM REPORT"));
  heading.append(kicker, create("h2", null, bounded(config.title, 140) || "Field report"));
  const desc = bounded(config.summary, 260);
  if (desc) heading.append(create("p", null, desc));
  card.append(heading);
  const progress = create("div", "report-progress");
  const meter = create("div", "report-meter"),
    track = create("span");
  meter.append(track);
  meter.setAttribute("role", "progressbar");
  meter.setAttribute("aria-label", "Report progress");
  meter.setAttribute("aria-valuemin", "0");
  meter.setAttribute("aria-valuemax", String(Math.max(1, fields.length)));
  const counter = create("span", "report-counter");
  progress.append(counter, meter);
  const stage = create("div", "report-stage"),
    footer = create("footer", "report-footer"),
    message = create("p", "report-message");
  message.setAttribute("role", "status");
  card.append(progress, stage, footer, message);
  target.replaceChildren(card);
  let current = 0,
    state = "edit",
    saving = false;
  const values = new Map();
  function show(focus = true) {
    stage.replaceChildren();
    footer.replaceChildren();
    message.textContent = "";
    const len = fields.length;
    counter.textContent =
      state === "saved" ? "Saved" : state === "review" ? "Review your answers" : len ? "Step " + (current + 1) + " of " + len : "No fields";
    meter.setAttribute("aria-valuenow", String(state === "edit" ? current : len));
    track.style.setProperty("--report-progress", len ? String((state === "edit" ? current : len) / len) : "0");
    const prompt = create("h3", "report-prompt");
    prompt.tabIndex = -1;
    stage.append(prompt);
    if (!len) {
      prompt.textContent = "No report fields available";
      return;
    }
    if (state === "saved") {
      prompt.textContent = "Report saved";
      stage.append(create("p", "report-hint", "Your answers were saved with this report."));
      if (focus) prompt.focus();
      return;
    }
    if (state === "review") {
      prompt.textContent = "Ready to record?";
      const dl = create("dl", "report-review");
      for (const [i, field] of fields.entries()) {
        const value = values.get(field.id);
        const term = create("dt", null, field.label),
          description = create("dd");
        description.append(
          button(
            value === undefined ? "Not entered" : [value, field.unit].filter((x) => x !== "" && x !== undefined).join(" "),
            () => {
              if (saving) return;
              state = "edit";
              current = i;
              show();
            },
            "report-answer",
          ),
        );
        dl.append(term, description);
      }
      stage.append(dl);
      footer.append(
        button(
          "‹ Back",
          () => {
            if (!saving) {
              state = "edit";
              show();
            }
          },
          "report-quiet",
        ),
      );
      const save = button(onSave ? "Save report" : "No save destination", async () => {
        if (!onSave || saving) return;
        saving = true;
        save.disabled = true;
        message.textContent = "Saving…";
        try {
          await onSave(Object.fromEntries(values));
          state = "saved";
          show();
        } catch (error) {
          message.textContent = error instanceof Error ? error.message : "Couldn’t save the report. Your answers are still here.";
        } finally {
          saving = false;
          save.disabled = false;
        }
      });
      save.disabled = !onSave;
      footer.append(save);
      if (focus) prompt.focus();
      return;
    }
    const field = fields[current],
      existing = values.get(field.id);
    const fieldImage = reportIllustration(field.art?.illustration);
    if (fieldImage) stage.insertBefore(fieldImage, prompt);
    const fieldIcon = reportIcon(field.art?.icon ?? fieldIcons[field.kind]);
    if (fieldIcon) prompt.append(fieldIcon);
    prompt.append(create("span", null, field.label));
    const hint = photoLabel[["choice", "scale", "number", "text"].indexOf(field.kind)];
    stage.append(create("p", "report-hint", [hint, field.unit, field.required ? "Required" : "Optional"].filter(Boolean).join(" · ")));
    let input,
      selected = existing;
    if (field.kind === "choice") {
      const choices = create("div", "report-choices");
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", field.label);
      for (const [i, opt] of field.options.entries()) {
        const control = button(
          undefined,
          () => {
            selected = selected === opt ? undefined : opt;
            for (const peer of choices.children) peer.setAttribute("aria-pressed", String(peer === control && selected === opt));
            message.textContent = "";
          },
          "report-choice",
        );
        control.setAttribute("aria-pressed", String(opt === selected));
        control.setAttribute("aria-label", opt);
        const media = field.optionArt?.[i];
        const image = reportIllustration(media?.illustration);
        const icon = reportIcon(media?.icon);
        if (image) {
          image.loading = "lazy";
          control.append(image);
          control.classList.add("report-choice-illustrated");
        }
        const caption = create("span", "report-choice-caption");
        if (icon) caption.append(icon);
        caption.append(create("span", null, opt));
        control.append(caption);
        choices.append(control);
      }
      stage.append(choices);
    } else {
      input = create("input", "report-input");
      input.setAttribute("aria-label", field.label);
      input.autocomplete = "off";
      input.value = existing ?? "";
      if (field.kind === "scale") {
        input.type = "range";
        input.min = String(field.min);
        input.max = String(field.max);
        input.step = Number.isInteger(field.min) && Number.isInteger(field.max) ? "1" : "any";
        input.value = existing ?? String((field.min + field.max) / 2);
        const scale = create("div", "report-scale"),
          currentValue = create(
            "output",
            "report-value",
            existing === undefined ? "—" : String(existing) + (field.unit ? " " + field.unit : ""),
          );
        const labels = create("div", "report-scale-label");
        labels.append(create("span", null, field.min), create("span", null, field.max));
        input.addEventListener("input", () => {
          selected = input.valueAsNumber;
          currentValue.textContent = String(selected) + (field.unit ? " " + field.unit : "");
          message.textContent = "";
        });
        input.addEventListener("click", () => {
          if (selected === undefined) {
            selected = input.valueAsNumber;
            currentValue.textContent = String(selected) + (field.unit ? " " + field.unit : "");
            message.textContent = "";
          }
        });
        scale.append(currentValue, input, labels);
        stage.append(scale);
      } else {
        if (field.kind === "number") {
          input.type = "number";
          input.inputMode = "decimal";
          input.step = "any";
          if (field.min !== undefined) input.min = String(field.min);
          if (field.max !== undefined) input.max = String(field.max);
          input.placeholder = "Enter a value";
        } else {
          input.type = "text";
          input.maxLength = 400;
          input.placeholder = "Something worth noting…";
        }
        input.addEventListener("input", () => {
          message.textContent = "";
        });
        stage.append(input);
      }
    }
    const advance = () => {
      if (input && field.kind !== "scale") {
        if (!input.checkValidity()) {
          message.textContent = "Enter a valid value within the allowed range.";
          input.focus();
          return;
        }
        selected = input.value.trim() ? (field.kind === "number" ? input.valueAsNumber : input.value.trim()) : undefined;
      }
      if (field.required && selected === undefined) {
        message.textContent = "Add an answer before continuing.";
        input?.focus();
        return;
      }
      if (selected !== undefined) values.set(field.id, selected);
      else values.delete(field.id);
      if (current === len - 1) state = "review";
      else current++;
      show();
    };
    if (input && field.kind !== "scale")
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          advance();
        }
      });
    const back = button(
      "‹ Back",
      () => {
        current--;
        show();
      },
      "report-quiet",
    );
    back.disabled = current === 0;
    footer.append(back, button(current === len - 1 ? "Review →" : "Next →", advance));
    if (focus) prompt.focus();
  }
  show(false);
  return card;
}
