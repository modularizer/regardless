/** Discoverable real render recipes. Examples are synthetic and contain no archive/user data. */
import { appearanceCatalog } from "./appearance.js";
import type { BoardDisplay } from "./agent-board.js";

export interface ComponentProperty {
  key: string;
  type: string;
  required: boolean;
  description: string;
}
type Entry = {
  id: BoardDisplay["blocks"][number]["type"];
  label: string;
  category: "Weather" | "Data" | "Briefing";
  description: string;
  props: ComponentProperty[];
  example: BoardDisplay["blocks"][number];
};
const p = (key: string, type: string, description: string, required = true) => ({ key, type, required, description });
const heading = p("heading", "string", "A short title (up to 100 characters).");
const unit = p("unit", "string", "Use the same unit across all values.", false);

export const components: Entry[] = [
  {
    id: "forecast-comparison",
    label: "Forecast revisions",
    category: "Weather",
    description:
      "Compare forecasts for one fixed target time. Keep vintages in order and mark unavailable readings as null; the measured baseline is optional.",
    props: [
      heading,
      p("target", "string", "The date and time all forecasts describe."),
      unit,
      p("forecasts", "reading[]", "1–12 distinct labels with numeric or null values, oldest first."),
      p("observed", "number | null", "Comparable measured reading, not another forecast.", false),
    ],
    example: {
      type: "forecast-comparison",
      heading: "How the forecast moved",
      target: "Tuesday · 4 PM",
      unit: "°F",
      forecasts: [
        { label: "Sat · 3 days out", value: 45 },
        { label: "Sun · 2 days out", value: 40 },
        { label: "Mon · 1 day out", value: 37 },
        { label: "Tue · this morning", value: 36 },
      ],
      observed: 35,
    },
  },
  {
    id: "condition-timeline",
    label: "Weather timeline",
    category: "Weather",
    description: "Show weather at a sequence of hours or days, with precipitation chance kept separate from temperature.",
    props: [
      heading,
      unit,
      p("periods", "period[]", "1–12 ordered labels with condition, optional temperature and precipitation probability (0–100)."),
    ],
    example: {
      type: "condition-timeline",
      heading: "A changing morning",
      unit: "°F",
      periods: [
        { label: "7 AM", condition: "fog", temperature: 32, precipitationProbability: 5 },
        { label: "10 AM", condition: "partly-cloudy", temperature: 40, precipitationProbability: 10 },
        { label: "1 PM", condition: "rain", temperature: 45, precipitationProbability: 75 },
      ],
    },
  },
  {
    id: "weather",
    label: "Weather illustration",
    category: "Weather",
    description: "An editorial illustration for a known condition. Not a camera view or a measurement.",
    props: [
      heading,
      p("condition", "enum", "sunny, partly-cloudy, cloudy, rain, snow, wind, fog, aurora or neutral."),
      p("isDay", "boolean", "Switch the scene from daylight to night.", false),
      p("detail", "string", "Short contextual caption.", false),
    ],
    example: { type: "weather", heading: "Snow showers", condition: "snow", isDay: true, detail: "Illustration · not a camera image" },
  },
  {
    id: "series",
    label: "Line chart",
    category: "Data",
    description:
      "Compare a sequence of numeric readings with a common unit. Use the revisions card for forecasts and an observed baseline.",
    props: [heading, unit, p("points", "point[]", "1–64 ordered label/value pairs.")],
    example: {
      type: "series",
      heading: "Morning temperature",
      unit: "°F",
      points: [
        { label: "6 AM", value: 28 },
        { label: "7 AM", value: 30 },
        { label: "8 AM", value: 33 },
        { label: "9 AM", value: 38 },
        { label: "10 AM", value: 41 },
      ],
    },
  },
  {
    id: "metrics",
    label: "Key measurements",
    category: "Data",
    description: "Put a few important numbers side by side, each with its own label and unit.",
    props: [heading, p("items", "measurement[]", "1–16 label/value pairs with optional units.")],
    example: {
      type: "metrics",
      heading: "At the trailhead",
      items: [
        { label: "Temperature", value: 38, unit: "°F" },
        { label: "Wind gust", value: 14, unit: "mph" },
        { label: "Visibility", value: 9, unit: "mi" },
      ],
    },
  },
  {
    id: "list",
    label: "Observation list",
    category: "Briefing",
    description: "Summarize several observations, with a short detail or source under each one.",
    props: [heading, p("items", "item[]", "1–16 titles with an optional detail for each.")],
    example: {
      type: "list",
      heading: "Trail notes",
      items: [
        { title: "Upper loop", detail: "Packed snow under a fresh dusting" },
        { title: "Lower cutover", detail: "Some exposed dirt in sunny stretches" },
        { title: "Parking", detail: "Spaces available at 8:40 AM" },
      ],
    },
  },
  {
    id: "text",
    label: "Field note",
    category: "Briefing",
    description: "A short finding or explanation in the agent's own words. Treat it as prose, not structured measurements.",
    props: [heading, p("text", "string", "Plain text of up to 2,000 characters.")],
    example: {
      type: "text",
      heading: "What changed overnight",
      text: "The newest forecast backs off the early snow. The two earlier outlooks kept it around until noon. No nearby snow-depth observation has arrived yet.",
    },
  },
  {
    id: "report",
    label: "Report overview",
    category: "Briefing",
    description: "Preview a report’s questions as information. The exported view does not contain active inputs.",
    props: [heading, p("spec", "report spec", "Validated report title, optional art/theme, and questions.")],
    example: {
      type: "report",
      heading: "Trail check-in",
      spec: {
        title: "After the loop",
        fields: [
          { id: "surface", label: "How was the surface?", kind: "choice", options: ["Dry", "Damp", "Muddy", "Snowy"] },
          { id: "note", label: "Anything worth remembering?", kind: "text" },
        ],
      },
    },
  },
];
export const componentTypes = components.map((item) => item.id);
export const componentCatalog = { version: 1, components, themes: appearanceCatalog.themes.map(({ id, name }) => ({ id, name })) };
export function componentExample(id: unknown) {
  return components.find((item) => item.id === id)?.example;
}

