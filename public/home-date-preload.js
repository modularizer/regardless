/** Visible dates first, then up to seven dates in either direction.
 * All intervals use calendar days, not elapsed device-local milliseconds. */
const dayMs = 86_400_000;
const dayIndex = (date) => Date.parse(date + "T00:00:00Z") / dayMs;
const dayName = (index) => new Date(index * dayMs).toISOString().slice(0, 10);
const beforeAfter = 7;
const chunkSize = 8;
const retryMs = 20_000;

export function createDatePreload({ has, load, data, failed = () => {} }) {
  const attempts = new Map();
  let view, task, timer;

  function nextRange() {
    if (!view) return null;
    const { left, right, floor, cap } = view;
    const pending = (first, last, reverse) => {
      const low = Math.max(first, floor),
        high = Math.min(last, cap),
        wanted = [];
      for (let day = low; day <= high; day++) {
        if (!has(dayName(day)) && (attempts.get(day) ?? 0) <= Date.now()) wanted.push(day);
      }
      if (!wanted.length) return null;
      const start = reverse ? Math.max(low, wanted.at(-1) - chunkSize + 1) : wanted[0];
      const end = reverse ? wanted.at(-1) : Math.min(high, start + chunkSize - 1);
      return { start, end };
    };
    const visible = pending(left, right, true);
    if (visible) return { ...visible, visible: true };
    const nearby = pending(left - beforeAfter, left - 1, true) ?? pending(right + 1, right + beforeAfter, false);
    return nearby && { ...nearby, visible: false };
  }

  function intersects({ start, end }) {
    return Boolean(view && start <= view.right && end >= view.left);
  }

  function schedule() {
    clearTimeout(timer);
    const next = nextRange();
    if (task && next?.visible && !intersects(task.range)) {
      task.controller.abort();
      task = null;
    }
    if (!task && next) timer = setTimeout(pump, next.visible ? 0 : 120);
  }

  async function pump() {
    if (task) return;
    const range = nextRange();
    if (!range) return;
    const controller = new AbortController();
    const active = { range, controller };
    task = active;
    const dates = Array.from({ length: range.end - range.start + 1 }, (_, i) => dayName(range.start + i));
    const call = { end: dates.at(-1), count: dates.length, dates, priority: range.visible ? "auto" : "low" };
    try {
      const answer = await load(call, controller.signal);
      if (task === active && !controller.signal.aborted) data(answer, { ...call, visible: intersects(range) });
    } catch (error) {
      if (task === active && !controller.signal.aborted) failed(error, { ...call, visible: intersects(range) });
    } finally {
      if (task === active) {
        task = null;
        for (let day = range.start; day <= range.end; day++) {
          attempts.delete(day);
          attempts.set(day, Date.now() + retryMs);
        }
        while (attempts.size > 192) attempts.delete(attempts.keys().next().value);
        schedule();
      }
    }
  }

  function pause() {
    view = null;
    clearTimeout(timer);
    task?.controller.abort();
    task = null;
  }

  return {
    view(first, last, floor, cap) {
      const [left, right, minimum, maximum] = [first, last, floor, cap].map(dayIndex);
      if (![left, right, minimum, maximum].every(Number.isInteger) || left > right || minimum > maximum) return pause();
      if (left === view?.left && right === view.right && minimum === view.floor && maximum === view.cap) return;
      view = { left, right, floor: minimum, cap: maximum };
      schedule();
    },
    pause,
    reset() {
      pause();
      attempts.clear();
    },
  };
}
