// Representative near-offshore grid points, not buoys or individual surf breaks.
const coasts = [
  { id:"oregon-coast", name:"Oregon Coast", aliases:["coast of oregon","oregon coastline"], timezone:"America/Los_Angeles",
    points:[["North · offshore from Astoria",46.16,-124.16],["Central · offshore from Newport",44.63,-124.23],["South · offshore from Brookings",42.06,-124.44]] },
  { id:"washington-coast", name:"Washington Coast", aliases:["coast of washington","washington coastline"], timezone:"America/Los_Angeles",
    points:[["North · offshore from La Push",47.91,-124.88],["Central · offshore from Moclips",47.25,-124.40],["South · offshore from Long Beach",46.36,-124.22]] },
  { id:"northern-california-coast", name:"Northern California Coast", aliases:["northern california coastline"], timezone:"America/Los_Angeles",
    points:[["North · offshore from Crescent City",41.74,-124.32],["Central · offshore from Eureka",40.8,-124.30],["South · offshore from Fort Bragg",39.45,-123.95]] },
];
export function marineRegion(value) {
  const key=String(value ?? "").toLowerCase().trim().replace(/^the\s+/,"").replace(/-/g," ").replace(/\s+/g," ");
  return coasts.find(region=>region.name.toLowerCase()===key || region.aliases.includes(key));
}
