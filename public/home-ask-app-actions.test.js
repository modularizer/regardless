import {expect,it} from "vitest";
import {askAppControlQuestion,authorizesAskAppAction,localAppCard,localAppHelp} from "./home-ask-app-actions.js";
import {namedAskLocation,validateAskCard} from "./home-ask-intent.js";
import {homeAskModelInput,validateAskPlanningOutput} from "./home-ask-model-input.js";
const today="2026-12-21";
it.each([
  ["switch to Washington DC",{view:"forecast",location:"Washington, DC"}],
  ["show me tomorrow",{view:"day",date:"2026-12-22",source:"auto",metric:"all"}],
  ["give the wave forecast for La Jolla Shores",{view:"marine",date:today,location:"La Jolla Shores",locationDate:"today"}],
  ["Show me knots",{view:"app",path:"knots"}],
  ["go back to home",{view:"app",path:"home"}],
  ["switch to dark mode",{view:"app",path:"dark"}],
  ["open upcoming events",{view:"app",path:"calendar"}],
  ["open forecast options",{view:"app",path:"options"}],
])("routes %s to a checked app view without requiring a model", (q,card)=>{
  expect(localAppCard(q,today)).toEqual(card);
  expect(validateAskCard(card,today)).toEqual(card);
});
it("grounds help in actual controls without running an action",()=>{
  for(const q of ["what does the grid mean","how do I switch to knots","how do I see yesterday’s forecast"]){
    expect(localAppHelp(q)).toMatch(/grid|knots|date/i);
    expect(localAppCard(q,today)).toBeNull();
  expect(namedAskLocation(q)).toBeNull();
    expect(askAppControlQuestion(q)).toBe(false);
  }
  expect(localAppCard("will the wind pick up tomorrow",today)).toBeNull();
});
it("limits provider actions to the advertised controls and directed requests",()=>{
  const q="Could you bring up the knot library for me?";
  expect(localAppCard(q,today)).toBeNull();
  expect(namedAskLocation(q)).toBeNull();
  expect(authorizesAskAppAction("knots",q)).toBe(true);
  expect(authorizesAskAppAction("celsius",q)).toBe(false);
  expect(authorizesAskAppAction("knots","How do I open the knot library?")).toBe(false);
  expect(validateAskCard({view:"app",path:"delete-all"},today)).toBeNull();
  expect(validateAskCard({view:"app",path:"https://example.test"},today)).toBeNull();
  const input=homeAskModelInput(q,today,today);
  expect(input.name).toBe("weather_app_action");
  expect(input.instructions).toContain("knots = Open the knot library");
  expect(validateAskPlanningOutput({action:"knots"},input.name,today)).toEqual({view:"app",path:"knots"});
  expect(validateAskPlanningOutput({action:"knots",extra:true},input.name,today)).toBeNull();
  expect(homeAskModelInput("Open the forecast grid for tomorrow",today,today).name).toBe("weather_card_intent");
});
