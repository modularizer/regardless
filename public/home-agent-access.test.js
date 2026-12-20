import { describe,expect,it } from "vitest";
import { agentAccessIntent } from "./home-agent-access.js";
describe("Ask agent setup commands",()=>{
  it("recognizes explicit local setup commands without a model",()=>{
    expect(agentAccessIntent("Connect an agent")).toEqual({name:""});
    expect(agentAccessIntent("Please create an agent credential named weather-assistant.")).toEqual({name:"weather-assistant"});
    expect(agentAccessIntent("Manage my agent credentials")).toEqual({name:""});
  });
  it("does not confuse research questions or incoming credentials with commands",()=>{
    for(const input of ["Can I connect an agent?","How do I set up the API?", "connect an agent using this token 123", "What agents know about API access?","https://example.org/connect an agent"]) {
      expect(agentAccessIntent(input)).toBeNull();
    }
  });
});
