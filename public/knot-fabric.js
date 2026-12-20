/** Original cloth diagrams. The two tones distinguish the ends, not different ties. */
const ns = "http://www.w3.org/2000/svg";
let serial = 0;
const band="M123 27C135 70 150 89 180 98C210 89 225 70 237 27L226 22C215 59 205 78 180 85C155 78 145 59 134 22Z";
const narrow="M196 84C199 114 204 151 213 185L201 195L189 187C186 147 182 113 182 88Z";
const narrowLeft="M198 83C188 112 168 147 154 181L138 190L129 178C149 150 166 113 180 89Z";
const cross="M158 79C172 111 203 143 241 159L256 183L228 187C194 168 164 130 147 85Z";
const blade="M167 92C165 123 158 164 147 194L178 218L210 194C198 153 193 118 192 92Z";
const wrap="M157 88Q180 82 202 90L197 111Q179 116 158 107Q154 99 157 88Z";
const bowTail="M190 74C199 95 204 107 197 124C190 140 187 159 193 176C207 182 221 183 233 172C233 153 222 133 216 117C208 98 214 89 208 69Z";
const bowUp="M171 103Q159 85 162 70C169 52 179 36 196 21C208 23 217 31 222 40C204 56 186 69 188 86L194 101Z";
const frontBow="M178 106C161 102 151 86 127 86L116 93Q112 114 117 139L130 147C153 145 163 130 180 127C197 130 207 147 231 148L244 139Q247 114 242 92L229 85C205 87 197 102 178 106Z";
const rearBow="M180 106C163 108 146 87 119 90L105 102L108 135L120 143Q155 139 182 123Q210 137 239 143L252 135L255 104L241 90C218 87 201 105 180 106Z";
const bowWrap="M168 104Q179 101 193 103Q199 114 193 129Q181 134 168 129Q162 118 168 104Z";
const dark=path=>[path,"back"];
const silk=path=>[path,"front"];
const necktie=[
  [[dark(narrow),silk("M153 80C148 113 140 151 119 191L144 215L177 201C173 161 172 116 170 83Z")],"M142 175Q160 133 208 118",[143,201]],
  [[dark(narrowLeft),silk(cross)],"M231 153Q242 109 154 108",[239,175]],
  [[dark("M210 102Q214 83 197 82L158 84Q149 97 153 110L206 111Z"),dark(narrowLeft),silk(cross),silk(wrap)],"M235 153Q258 78 185 62",[239,175]],
  [[dark(narrowLeft),silk("M157 101Q149 81 165 64C179 50 201 44 210 22L240 27L248 47C230 63 208 71 193 86L187 105Z"),dark(wrap)],"M237 46Q212 62 191 78Q181 92 181 120",[230,40]],
  [[dark(narrow),silk(blade),silk(wrap)],"M201 89Q200 69 187 58",null,"M179 109Q174 118 175 132M183 112Q189 125 189 138"],
];
const bow=[
  [[dark(bowTail),silk("M152 69C144 98 144 114 131 142C122 162 120 190 125 202Q145 213 164 199C176 178 171 152 162 130C157 112 162 91 168 74Z")],"M137 177Q144 136 199 111",[143,194]],
  [[dark(bowTail),silk("M151 70Q153 109 181 107Q204 104 207 77L192 71Q190 93 178 91Q170 87 168 73Z"),silk(bowUp)],"M205 159Q227 139 225 116",[211,164]],
  [[dark(bowUp),silk(frontBow)],"M216 36Q243 69 189 108Q175 128 181 157",[213,37],"M129 95Q147 107 169 115M229 94Q210 106 192 114"],
  [[dark(frontBow),silk("M179 89Q198 94 192 116C190 134 213 150 206 169C196 188 172 193 158 175C163 151 151 133 165 110Z")],"M188 174Q235 151 233 119Q229 104 217 108",[180,172],"M179 118Q177 139 185 157"],
  [[dark("M146 115Q130 103 112 100L108 119L119 133Q138 137 165 128L202 133Q222 151 246 143L252 120Q225 105 194 110Z"),silk(frontBow),silk(bowWrap)],"M231 157Q220 134 196 126Q170 116 142 123",null,"M128 97Q147 105 168 115M232 97Q211 105 193 115"],
  [[dark(rearBow),silk(frontBow),silk(bowWrap)],null,null,"M127 95Q145 103 166 113M127 137Q146 129 166 122M233 94Q216 105 193 113M232 139Q214 132 194 123M175 106Q178 115 176 127M187 105Q190 116 187 126"],
];
const steps=(kind, list)=>list.map(([title,text],i)=>({title,text,drawing:{fabric:{kind,i}}}));
export const dressKnots=[
  {id:"four-in-hand",name:"Four-in-Hand",group:"binding",aliases:"dress tie necktie silk formal school",use:"A slim, slightly asymmetric necktie knot.",source:"https://www.charlestyrwhitt.com/us/editorial-style-tips/how-to-tie-a-four-in-hand-knot.html",steps:steps("necktie",[
    ["Set the lengths","Drape the tie face out under your collar. Let the wide blade hang well below the narrow one."],
    ["Cross the wide blade","Take the wide blade across the front of the narrow blade."],
    ["Make the front band","Bring the wide blade behind the narrow blade, then across its front again. Keep this band loose."],
    ["Up through the collar loop","Bring the wide blade up from underneath, through the opening between the knot and your neck."],
    ["Tuck and tighten","Feed the wide blade down through the front band. Hold the narrow blade and slide the knot up to your collar."],
  ])},
  {id:"bow-tie",name:"Bow Tie",group:"binding",aliases:"dress tie self tie bowtie black tie tuxedo formal silk",use:"A self-tied bow for a dinner jacket or shirt.",source:"https://www.thetiebar.com/blogs/how-to/how-to-tie-a-bow-tie",steps:steps("bow",[
    ["Start with uneven ends","Drape the bow tie under your collar with one end slightly longer."],
    ["Cross and lift the long end","Cross the long end over the short end. Bring it up through the neck opening and hold it out of the way."],
    ["Fold the short end","Fold the shorter end sideways into the front bow. Hold it at the middle against your collar."],
    ["Drop the long end over the center","Let the long end fall down over the front bow. Pinch the front bow to keep an opening behind it."],
    ["Tuck a fold through the back","Fold the hanging end back on itself, then push that fold, not the tip, through the opening behind the front bow."],
    ["Even out the bow","Pull the two folded loops to snug the knot. Adjust the loops and tails until both sides sit evenly."],
  ])},
];

export function renderFabricTie({kind,i}, label, guides = false) {
  const id = "fabric-tie-" + ++serial;
  const [pieces, motion, tip, fold] = (kind === "bow" ? bow : necktie)[i];
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", kind === "bow" ? "99 10 161 208" : "100 16 164 210");
  svg.dataset.fabricTie = kind;
  if (guides) { svg.setAttribute("role","img"); svg.setAttribute("aria-label",label); }
  else svg.setAttribute("aria-hidden","true");
  const [shine, main, shade] = kind === "bow" ? ["#b57178","#703b57","#442d48"] : ["#b7cbe6","#496b9e","#283c63"];
  const str=(path, attrs)=>'<path d="'+path+'" '+attrs+'/>';
  const material=(tone,path)=>str(path,'fill="url(#'+id+'-'+tone+')" stroke="'+shade+'" stroke-width="1.5" stroke-linejoin="round"')+
    str(path,'fill="url(#'+id+'-weave)"');
  svg.innerHTML =
    '<defs><linearGradient id="'+id+'-front" x2="1" y2="0"><stop stop-color="'+shade+'"/><stop offset=".28" stop-color="'+main+'"/><stop offset=".5" stop-color="'+shine+'"/><stop offset=".72" stop-color="'+main+'"/><stop offset="1" stop-color="'+shade+'"/></linearGradient>'+
    '<linearGradient id="'+id+'-back" x2="1" y2="1"><stop stop-color="'+main+'"/><stop offset="1" stop-color="'+shade+'"/></linearGradient>'+
    '<pattern id="'+id+'-weave" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(31)"><path d="M0 0V7" stroke="#fff" stroke-opacity=".13" stroke-width="1"/></pattern>'+
    '<marker id="'+id+'-arrow" viewBox="0 0 10 10" refX="8" refY="5" orient="auto" markerWidth="5" markerHeight="5"><path d="M1 1L8 5L1 9" fill="none" stroke="#ffd6a4" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>'+
    str("M129 20Q180 48 231 20L249 46L270 61V218H91V61L111 46Z",'fill="#283e53" fill-opacity=".65"')+
    str("M177 93H184V218H177Z",'fill="#415970" opacity=".6"')+
    material("back",band)+str("M130 21Q143 64 177 76L146 102L111 47Z M230 21Q217 64 183 76L214 102L249 46Z",'fill="#e0e9ef" stroke="#91a9bd" stroke-width="1"')+
    pieces.map(([path,tone])=>material(tone,path)).join("")+
    (fold?str(fold,'fill="none" stroke="'+shine+'" stroke-width="1.6" stroke-linecap="round" opacity=".42"'):"")+
    (guides&&motion?str(motion,'fill="none" stroke="#ffd6a4" stroke-width="2.5" stroke-dasharray="4 5" stroke-linecap="round" marker-end="url(#'+id+'-arrow)"'):"")+
    (guides&&tip?'<circle cx="'+tip[0]+'" cy="'+tip[1]+'" r="4" fill="#ffd6a4" stroke="#623f55" stroke-width="1.4"/>':"");
  return svg;
}
