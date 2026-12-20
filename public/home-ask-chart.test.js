import {describe,it,expect} from "vitest";
import {askChartKinds,chartsFromWeatherEvidence,orderTooltipRows,validateAskChart} from "./home-ask-chart.js";
const base={title:"Winter snow",kind:"line",labels:["2024","2025","2026"],series:[{name:"Snow",unit:"in",values:[0,null,16]}]};
describe("Weather chart schema",()=>{
  it("accepts each declared bounded mark and keeps null vs zero",()=>{
    for(const kind of askChartKinds) {
      const raw = kind==="range" ? {...base,kind,series:[base.series[0],{name:"Upper",unit:"in",values:[4,8,22]}]} : {...base,kind};
      expect(validateAskChart(raw),kind).toMatchObject({series:[expect.objectContaining({values:[0,null,16]}),...(kind==="range" ? [expect.any(Object)] : [])]});
    }
  });
  it("rejects mismatched units, lengths, unsafe actions and invalid anchors",()=>{
    expect(validateAskChart({...base,series:[...base.series,{name:"Days",unit:"days",values:[1,2,3]}]})).toBeNull();
    expect(validateAskChart({...base,dates:["2025-02-29",null,null]})).toBeNull();
    expect(validateAskChart({...base,href:"javascript:alert(1)"})).toBeNull();
    expect(validateAskChart({...base,series:[{name:"Snow",values:[Number.NaN,2,3]}]})).toBeNull();
    expect(validateAskChart({...base,location:"42.560,-114.49"})).toBeNull();
    expect(validateAskChart({...base,x:[1,2,3]})).toBeNull();
  });
  it("builds compatible plots only from real numeric tool evidence",()=>{
    const rows=[{label:"Snow",unit:"in",rawValue:0,date:"2025-01-01"},{label:"Snow",unit:"in",rawValue:1.25,date:"2026-01-01"},
      {label:"Snow",unit:"in",rawValue:null},{label:"Weather days",unit:"days",rawValue:13}];
    expect(chartsFromWeatherEvidence("Plot these as a histogram",rows)).toMatchObject([{kind:"histogram",series:[{values:[0,1.25]}]}]);
    expect(chartsFromWeatherEvidence("What does this mean?",rows)).toEqual([]);
  });
});

it("converts source readings at display time, including temperatures below freezing and differences",async()=>{
  const {displayAskChartUnits}=await import("./home-ask-chart.js");
  const chart={title:"Temperatures (°C)",kind:"line",labels:["A","B","C"],series:[
    {name:"High",unit:"°C",values:[10,-10,null]},
    {name:"Low",unit:"°C",values:[0,-20,null]},
  ]};
  expect(displayAskChartUnits(chart,"f")).toMatchObject({title:"Temperatures (°F)",series:[
    {unit:"°F",values:[50,14,null]},{unit:"°F",values:[32,-4,null]},
  ]});
  expect(chart.series[0].values).toEqual([10,-10,null]);
  expect(displayAskChartUnits(chart,"c")).toEqual(chart);
  expect(displayAskChartUnits({...chart,title:"Forecast revision (°C)"}, "f").series[0].values).toEqual([18,-18,null]);
});

it("sorts tooltip labels with their numeric values, keeping ties stable and missing values last",()=>{
  const rows=[{name:"Missing",value:null},{name:"Negative",value:-2},{name:"Smaller",value:9},
    {name:"Larger",value:100},{name:"Zero",value:0},{name:"Tied",value:9}];
  expect(orderTooltipRows(rows).map(row=>row.name)).toEqual(["Larger","Smaller","Tied","Zero","Negative","Missing"]);
  expect(rows[0].name).toBe("Missing");
});
