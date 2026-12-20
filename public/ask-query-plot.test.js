import {expect,it} from "vitest";
import {bindQueryPlot} from "./ask-query-plot.js";
it("plots arbitrary result columns, retaining nulls and optional numerical axes",()=>{
 const result={columns:["phase","one","two","axis"],rows:[["a","18",null,3],["b",21,"5.5",7]]};
 const spec={kind:"scatter",labels:"phase",x:"axis",title:"Comparison",series:[{column:"one"},{column:"two"}]};
 expect(bindQueryPlot(result,spec)).toMatchObject({kind:"scatter",labels:["a","b"],x:[3,7],series:[{values:[18,21]},{values:[null,5.5]}]});
 expect(bindQueryPlot(result,{...spec,labels:"not_a_column"})).toBeNull();
});
