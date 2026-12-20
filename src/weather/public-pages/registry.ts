import { nwsPublicPage, parseNwsPublicPage } from "./nws-public-page.js";
import { page as weatherForecastPage, parse as parseWeatherForecast } from "./weather-forecast.js";
import { timeanddatePage, parseTimeanddate } from "./timeanddate.js";
import { weatherComPage, parseWeatherComPage } from "./weather-com-page.js";
import type { Publisher } from "./types.js";

/** Only checked-in publisher adapters can cause a network request; never accept user-supplied origins here. */
export const defaultPublishers: readonly Publisher[] = [
  {
    id: "weather-com",
    adapterFile: "weather-com-page.ts",
    label: "Weather.com",
    host: "weather.com",
    cityName: true,
    page: weatherComPage,
    parse: parseWeatherComPage,
  },
  {
    id: "weather-gov",
    adapterFile: "nws-public-page.ts",
    label: "Weather.gov webpage",
    host: "forecast.weather.gov",
    page: nwsPublicPage,
    parse: parseNwsPublicPage,
  },
  {
    id: "timeanddate",
    adapterFile: "timeanddate.ts",
    label: "Timeanddate",
    host: "www.timeanddate.com",
    cityName: true,
    page: timeanddatePage,
    parse: parseTimeanddate,
  },
  {
    id: "weather-forecast-com",
    adapterFile: "weather-forecast.ts",
    label: "Weather-Forecast.com",
    host: "www.weather-forecast.com",
    cityName: true,
    page: weatherForecastPage,
    parse: parseWeatherForecast,
  },
];
