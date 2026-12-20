import { afterEach, expect, test, vi } from "vitest";
import { readWeatherUnits, setWeatherTemperatureUnit, displayWeatherTemperature } from "./weather-units.js";
import { temp } from "./same-date-weather.js";

afterEach(() => { vi.unstubAllGlobals(); });

test("Fahrenheit is the default and display conversion follows the active profile preference", () => {
  const values = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
  });
  expect(readWeatherUnits()).toEqual({ temperature: "f" });
  expect(temp(20)).toBe("68°");
  expect(temp(0)).toBe("32°");
  expect(setWeatherTemperatureUnit("c")).toBe(true);
  expect(temp(20)).toBe("20°");
  expect(displayWeatherTemperature(null)).toBeNaN();
  expect(readWeatherUnits("other-profile")).toEqual({ temperature: "f" });
  expect(setWeatherTemperatureUnit("kelvin")).toBe(false);
});

test("blocked persistence falls back to Fahrenheit without claiming success", () => {
  vi.stubGlobal("localStorage", {
    getItem: () => { throw new Error("blocked"); },
    setItem: () => { throw new Error("blocked"); },
  });
  expect(setWeatherTemperatureUnit("c")).toBe(false);
  expect(readWeatherUnits()).toEqual({ temperature: "f" });
});
