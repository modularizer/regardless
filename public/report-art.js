/** Decorative bundled SVGs. IDs never become markup, remote URLs or arbitrary file paths. */
const svgNS="http://www.w3.org/2000/svg";
const safeId=id=>typeof id==="string"&&/^[a-z][a-z0-9-]{0,47}$/.test(id);

/** A labeled surrounding control supplies the meaning; the art itself is decorative. */
export function reportIcon(id){
  if(!safeId(id))return null;
  const svg=document.createElementNS(svgNS,"svg");
  svg.setAttribute("viewBox","0 0 24 24");
  svg.setAttribute("focusable","false");
  svg.setAttribute("aria-hidden","true");
  svg.classList.add("report-icon");
  const use=document.createElementNS(svgNS,"use");
  const expanded=id.startsWith("lucide-");
  const bucket=id.charAt("lucide-".length);
  if(expanded){
    if(!/^[a-z]$/.test(bucket))return null;
    svg.setAttribute("fill","none");
    svg.setAttribute("stroke","currentColor");
    svg.setAttribute("stroke-width","1.65");
    svg.setAttribute("stroke-linecap","round");
    svg.setAttribute("stroke-linejoin","round");
  }
  const sprite=expanded?"icons-lucide/"+bucket+".svg":"icons.svg";
  use.setAttribute("href",new URL("./report-art/"+sprite+"#"+id, import.meta.url).href);
  svg.append(use);
  return svg;
}

/** Asset names are also checked against the catalog by the server when accepting reports. */
export function reportIllustration(id){
  if(!safeId(id))return null;
  const img=document.createElement("img");
  img.alt="";
  img.width=720;
  img.height=260;
  img.decoding="async";
  img.className="report-illustration";
  img.src=new URL("./report-art/"+id+".svg", import.meta.url).href;
  return img;
}
