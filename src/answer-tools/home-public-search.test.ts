import { beforeEach, expect, it, vi } from "vitest";
const { getSource, discover } = vi.hoisted(() => ({getSource:vi.fn(), discover:vi.fn()}));
vi.mock("../weather/upstream.js", () => ({getSource, sourceURL(base:string, fields:Record<string,string>) {
  const url = new URL(base);
  Object.entries(fields).forEach(([key,value])=>url.searchParams.set(key,value));
  return url;
}}));
vi.mock("../weather-reports/discovery.js", () => ({discoverPublicWeather:discover}));
import { publicAskLink, searchHomePublic } from "./home-public-search.js";
beforeEach(() => { getSource.mockReset(); discover.mockReset(); vi.stubEnv("REGARDLESS_BRAVE_SEARCH_API_KEY",""); });
it("rejects unsafe URLs, extra fetch instructions and exact street addresses", async () => {
  for (const url of ["http://example.org/snow","javascript:alert(1)","https://localhost/a","https://127.0.0.1/a",
    "https://foo.local/a","https://user@example.org/a","https://example.org:81/a"]) expect(publicAskLink(url)).toBeNull();
  expect(publicAskLink("https://www.weather.gov/a")).toBe("https://www.weather.gov/a");
  expect(await searchHomePublic({query:"rain",url:"http://127.0.0.1/"})).toEqual({status:"invalid"});
  expect(await searchHomePublic({query:"snow at 123 Main Street"})).toEqual({status:"invalid"});
  expect(getSource).not.toHaveBeenCalled();
});
it("uses fixed public providers and distinguishes references from unverified reports", async () => {
  getSource.mockResolvedValue({body:JSON.stringify({pages:[{id:426426,title:"Rain shadow",description:"Leeward side"}]})});
  discover.mockResolvedValue({reports:[{url:"https://example.org/report",title:"A public snow report",snippet:"Snow at a cafe",sourceLabel:"Public feed"},
    {url:"https://localhost/a",title:"invalid"}],sources:[{label:"Public feed",status:"ok"}]});
  const query="rain and snow Davis, CA";
  expect(await searchHomePublic({query})).toMatchObject({status:"ready",query,results:[
    {title:"Rain shadow",url:"https://en.wikipedia.org/?curid=426426",kind:"reference"},
    {title:"A public snow report",url:"https://example.org/report",kind:"unverified-report"},
  ]});
  const url = getSource.mock.calls[0]![0] as URL;
  expect(url.origin).toBe("https://en.wikipedia.org");
  expect(url.searchParams.get("q")).toBe(query);
  expect(discover).toHaveBeenCalledWith({query,limit:5});
});
it("uses the optional Brave token only as a scoped header, never in public result data or URLs", async () => {
  vi.stubEnv("REGARDLESS_BRAVE_SEARCH_API_KEY","fixture-secret");
  getSource.mockImplementation(async (url:URL) => ({body:JSON.stringify(url.hostname==="api.search.brave.com"
    ? {web:{results:[{title:"NWS Reference",url:"https://weather.gov/reference"}]}} : {pages:[]})}));
  discover.mockResolvedValue({reports:[],sources:[]});
  const result=await searchHomePublic({query:"historic weather"});
  expect(result).toMatchObject({status:"ready",results:[{source:"Brave Search",url:"https://weather.gov/reference"}]});
  const [request,,options]=getSource.mock.calls.find(([url])=>url.hostname==="api.search.brave.com")!;
  expect(request.href).not.toContain("fixture-secret");
  expect(options.braveSearchToken).toBe("fixture-secret");
  expect(JSON.stringify(result)).not.toContain("fixture-secret");
});
