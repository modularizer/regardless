import {expect,it} from 'vitest';
import {askForecastCalendar,explicitForecastWeekdays} from './home-ask-calendar.js';
it("understands explicit future weekday mentions without needing the word forecast",()=>{
  const today="2026-07-06";
  expect(askForecastCalendar(today).slice(0,2)).toEqual([["2026-07-06","Monday"],["2026-07-07","Tuesday"]]);
  expect(explicitForecastWeekdays("Compare the weather here this Wednesday and Thursday morning.",today)).toEqual(["2026-07-08","2026-07-09"]);
  expect(explicitForecastWeekdays("Can we plan a launch on Tuesday or Saturday at 8 a.m.?",today)).toEqual(["2026-07-07","2026-07-11"]);
  expect(explicitForecastWeekdays("What actually happened last Wednesday and Thursday?",today)).toEqual([]);
});
