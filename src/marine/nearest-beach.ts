import { readFile } from "node:fs/promises";
import type { Point } from "./providers.js";
import { beachCatalogFiles,namedIndexedBeaches,nearestIndexedBeach,parseBeachCatalog } from "./beach-catalog.js";
export { nearestFromCatalog,parseBeachCatalog } from "./beach-catalog.js";

let cached:Promise<ReturnType<typeof parseBeachCatalog>>|undefined;
const catalog=()=>cached??=Promise.all(beachCatalogFiles.map(name=>readFile(new URL("../../resources/surf/"+name,import.meta.url),"utf8")))
  .then(list=>list.flatMap(parseBeachCatalog))
  .catch(error=>{cached=undefined;throw error;});

export async function nearestPublicBeach(origin:Point) {
  return nearestIndexedBeach(origin,await catalog());
}

export async function findPublicBeaches(name:unknown,state?:unknown) {
  return namedIndexedBeaches(name,await catalog(),state);
}
