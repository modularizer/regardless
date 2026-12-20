import { dressKnots } from "./knot-fabric.js";
// Original teaching drawings. Each SVG uses the same 360×234 coordinate system.
// Paths trace one complete rope at a time; bridges redraw only the foreground
// strand at a crossing, and dashed arrows indicate the next motion.
const S = (rope, tip, { second, next, bridges = [], post = false } = {}) => ({ rope, tip, second, next, bridges, post });
const T = (title, text, drawing) => ({ title, text, drawing });
const check = (text, drawing) => T("Check your knot", text, drawing);
const overLoop = "M42 173 C100 173 152 158 190 112 C228 66 196 32 155 42 C111 53 118 112 161 134 L224 165";
const overOpen = "M42 173 C100 173 152 158 190 112 C228 66 196 32 155 42 C111 53 118 112 161 134 C214 168 257 158 249 120 C243 90 188 83 163 109 L132 139";
const overBridges = [["M175 128 Q189 113 199 97", 0], ["M145 123 Q157 133 172 141", 0]];
const figStart = "M48 184 C113 184 153 165 179 130 C203 97 218 51 181 43 C147 36 130 62 145 92 C160 124 205 141 244 143";
const figWrap = "M48 184 C113 184 153 165 179 130 C203 97 218 51 181 43 C147 36 130 62 145 92 C160 124 203 135 235 148 C270 162 250 199 215 187 C190 179 164 153 162 128";
const figDone = "M48 184 C113 184 153 165 179 130 C203 97 218 51 181 43 C147 36 130 62 145 92 C160 124 203 135 235 148 C270 162 250 199 215 187 C188 178 156 153 162 124 C164 111 184 81 176 57 L166 24";
const figBridges = [["M153 105 Q170 124 193 133",0], ["M164 118 Q177 92 178 79",0], ["M175 138 Q184 126 193 109",0]];
const bowLoop = "M177 20 L177 84 C177 129 128 119 128 94 C128 66 177 66 180 99 C184 129 213 140 237 162";
const bowUp = "M177 20 L177 84 C177 129 128 119 128 94 C128 66 177 66 180 99 C183 129 233 147 233 180 C233 213 163 218 143 191 C124 166 142 142 149 118 L152 66";
const bowWrap = bowUp + " C149 43 211 46 214 71 L197 104";
const bowDone = bowUp + " C149 43 211 46 214 71 C216 88 180 87 170 94 C160 101 173 121 186 146";
const bowBridges = [["M177 43 L177 69",0], ["M142 76 Q155 69 169 77",0], ["M145 131 Q151 109 151 96",0]];
const bight = "M55 74 H180 C230 74 230 159 180 159 H55";
const sheetOne = "M304 190 C250 190 222 159 197 131 L174 104";
const sheetWrap = "M304 190 C250 190 222 159 197 131 C168 101 139 95 141 67 C143 29 203 35 216 64 C230 94 223 137 218 165 L187 187";
const sheetDone = "M304 190 C250 190 222 159 197 131 C168 101 139 95 141 67 C143 29 203 35 216 64 C230 94 223 137 218 165 C211 203 186 178 177 149 L151 111";
const sheetBridge = [["M153 74 L132 74",0],["M178 159 L154 159",0],["M206 142 Q194 127 181 116",1]];
const doubleWrap = "M304 190 C250 190 222 159 197 131 C168 101 139 95 141 67 C143 29 203 35 216 64 C230 94 223 137 218 165 C211 203 137 188 126 144 C118 109 109 56 133 43 C162 25 191 39 200 65 C211 97 204 131 199 157 C194 183 170 156 157 135 L137 105";
const cloveFirst = "M40 80 H220 C255 80 255 107 220 115 L136 140";
const cloveSecond = "M40 80 H220 C255 80 255 107 220 115 L142 147 C120 156 119 183 148 184 H219 C249 184 252 148 224 145 L202 145";
const cloveDone = cloveSecond + " L160 123 L117 113";
const turn = "M30 97 H220 C263 97 263 115 220 118 L149 127 C125 136 149 151 173 151 H220 C262 151 261 174 220 175 L141 175";
const hitchOne = turn + " C111 176 103 136 113 97 C121 65 157 61 160 88 C164 112 141 128 125 112 L112 98";
const hitchDone = hitchOne + " C92 76 64 68 60 94 C55 123 78 143 96 127 C112 111 98 99 78 101 L51 116";
const slipLoop = "M44 173 C102 174 140 157 181 113 C219 71 192 37 154 43 C115 49 112 103 145 128 C164 143 187 149 222 157";
const slipDone = "M44 173 C102 174 140 157 181 113 C219 71 192 37 154 43 C115 49 112 103 145 128 C161 140 198 165 230 153 C260 141 244 99 219 103 C192 109 200 139 205 168 L230 193";
const cowFold = "M110 188 L119 100 C122 53 149 49 180 49 C214 49 239 59 241 99 L249 188";
const cowUp = "M135 195 L135 131 C135 99 104 87 107 63 C110 40 140 29 180 29 C220 29 250 40 253 63 C256 87 225 99 225 131 L225 195";
const cowDone = "M157 195 L157 110 C157 85 140 66 139 55 C138 35 117 35 116 55 L116 106 C116 132 139 148 180 148 C221 148 244 132 244 106 L244 55 C243 35 222 35 221 55 C220 66 203 85 203 110 L203 195";
const reefFirst = "M53 151 C96 159 153 132 182 101 C204 79 220 80 253 95 L301 115";
const reefOther = "M307 155 C258 163 224 146 193 115 C168 92 149 79 110 92 L64 111";
const reefFinalL = "M43 151 C99 152 143 150 180 138 C212 127 227 112 222 100 C219 89 207 85 171 91 C132 98 91 94 43 87";
const reefFinalR = "M317 151 C244 151 210 158 157 147 C128 140 125 126 138 113 C151 100 166 103 191 114 C225 129 273 105 317 90";
const guide = "https://www.animatedknots.com/";
export const categories = { all: "All knots", stopper: "Stoppers", loop: "Loops", bend: "Bends", hitch: "Hitches", binding: "Binding" };
export const knots = [
  {
    id: "overhand", name: "Overhand", group: "stopper", aliases: "thumb knot single stopper", use: "A small stopper at the end of a cord.", source: guide + "overhand-knot",
    steps: [
      T("Make a loop", "Cross the short end over the long part of the rope, leaving an opening wide enough for the end to pass through.", S(overLoop,[224,165],{next:"M234 174 Q261 145 217 110",bridges:[["M172 131 Q184 118 193 107",0]]})),
      T("Through the opening", "Bring the short end behind the loop and feed it through the opening toward you. Pull the tip all the way through.", S(overOpen,[132,139],{bridges:overBridges,next:"M135 135 L107 159"})),
      check("Pull the long part and the short end apart until the knot is snug. A tight overhand can be hard to untie.", S(overOpen,[132,139],{bridges:overBridges})),
    ],
  },
  {
    id: "figure-eight", name: "Figure Eight", group: "stopper", aliases: "figure 8 flemish stopper sailing", use: "A larger stopper that’s usually easier to undo.", source: guide + "figure-8-knot",
    steps: [
      T("Cross the end", "Cross the short end over the long part to make a loop. Leave enough tail for a wrap and a tuck.", S(figStart,[244,143],{next:"M253 146 Q282 176 238 190"})),
      T("Wrap behind", "Carry the short end behind the long part and bring it back up on the other side.", S(figWrap,[162,128],{bridges:[["M168 143 Q183 127 190 109",0]],next:"M160 119 Q182 85 174 61"})),
      T("Tuck into the first loop", "Feed the short end back through the original opening. Don’t tuck it through the newer bend.", S(figDone,[166,24],{bridges:figBridges})),
      check("Pull both ends to snug it. Look for two lobes and a distinct crossing in the middle.", S(figDone,[166,24],{bridges:figBridges})),
    ],
  },
  {
    id: "bowline", name: "Bowline", group: "loop", aliases: "fixed eye rabbit loop", use: "A fixed loop at the end of a line.", source: guide + "bowline-knot",
    steps: [
      T("Make the small loop", "Make a small loop in the long part, with the side leading to the short end crossing on top. Leave a long tail to make the larger loop.", S(bowLoop,[237,162],{bridges:[["M174 79 Q183 90 182 105",0]]})),
      T("Up through the hole", "Bring the short end back underneath the small loop and poke it up through the opening. The large loop below is the one you’ll keep.", S(bowUp,[152,66],{next:"M153 57 Q175 37 205 51",bridges:[["M148 119 Q151 104 151 87",0]]})),
      T("Around the long part", "Pass the short end behind the long part of the rope, then bring it back toward the small loop.", S(bowWrap,[197,104],{bridges:[["M177 42 L177 66",0]],next:"M205 112 Q190 128 171 110"})),
      check("Tuck the end back down through the small loop. Hold the large loop and pull the long part snug. The tail should finish inside the large loop.", S(bowDone,[186,146],{bridges:bowBridges})),
    ],
  },
  {
    id: "sheet-bend", name: "Sheet Bend", group: "bend", aliases: "weaver knot join different size ropes", use: "Join two cords, including different diameters.", source: guide + "sheet-bend-knot",
    steps: [
      T("Fold the thicker rope", "Fold the gold rope to make an open U-shaped bend. Pass the thinner blue end up through that bend from underneath.", S(bight,[174,104],{second:sheetOne,next:"M173 98 Q150 88 145 63"})),
      T("Go around both sides", "Bring the blue end around behind both legs of the gold bend. Keep the gold U open while you work.", S(bight,[187,187],{second:sheetWrap,bridges:[["M161 74 L130 74",0],["M182 159 L165 159",0]],next:"M182 182 Q160 157 165 126"})),
      check("Tuck the blue end under its own first turn, not back through the gold bend. Both short ends should finish on the same side.", S(bight,[151,111],{second:sheetDone,bridges:sheetBridge})),
    ],
  },
  {
    id: "double-sheet-bend", name: "Double Sheet Bend", group: "bend", aliases: "becket bend unequal ropes two wraps", use: "An extra wrap when the cords differ in size.", source: guide + "sheet-bend-knot",
    steps: [
      T("Start with a bend", "Make a U in the thicker gold rope. Bring the shorter end of the thinner blue rope up through the U.", S(bight,[174,104],{second:sheetOne,next:"M173 98 Q150 88 145 63"})),
      T("Make the first wrap", "Take the blue end behind both legs of the gold bend. Keep the first wrap loose so there’s room for another.", S(bight,[187,187],{second:sheetWrap,bridges:sheetBridge})),
      T("Add the second wrap", "Take the blue end behind both gold legs again in the same direction, laying the new wrap beside the first.", S(bight,[157,135],{second:doubleWrap.split(" L137 105")[0],bridges:sheetBridge,next:"M154 133 L138 104"})),
      check("Tuck the blue end under its own two turns. Snug the strands so the wraps sit side by side and the tails exit on the same side.", S(bight,[137,105],{second:doubleWrap,bridges:[...sheetBridge,["M161 74 L107 74",0],["M162 159 L111 159",0],["M127 145 Q135 168 155 179",1]]})),
    ],
  },
  {
    id: "square-knot", name: "Square Knot", group: "binding", aliases: "reef knot bundles parcels granny", use: "Tie up a bundle. Not for joining loaded ropes.", source: guide + "square-knot",
    steps: [
      T("Right over left", "Hold an end in each hand. Cross the right-hand end over the left-hand end, then pass it underneath.", S(reefFirst,[301,115],{second:reefOther,bridges:[["M176 101 L201 123",1]]})),
      T("Left over right", "The end now in your left hand goes over and under the other end. Reversing the hand order keeps you from tying a granny knot.", S(reefFinalL,[43,89],{second:reefFinalR,bridges:[["M204 127 Q216 119 221 110",0],["M143 142 Q151 146 164 148",1]],next:"M56 73 H22"})),
      check("Pull all four strands snug. The two ends of each cord should lie beside one another, and the knot should sit flat against the bundle.", S(reefFinalL,[43,89],{second:reefFinalR,bridges:[["M204 127 Q216 119 221 110",0],["M143 142 Q151 146 164 148",1]]})),
    ],
  },
  ...dressKnots,
  {
    id: "clove-hitch", name: "Clove Hitch", group: "hitch", aliases: "pole post two turns temporary", use: "A quick temporary wrap around a post.", source: guide + "clove-hitch-knot-rope-end",
    steps: [
      T("Wrap once around the post", "Bring the working end around the back of the post and back across the front. Keep hold of the longer part.", S(cloveFirst,[136,140],{post:true,next:"M125 141 Q115 162 137 175"})),
      T("Cross and wrap again", "Cross diagonally over the first wrap, then go behind the post again in the same direction.", S(cloveSecond,[202,145],{post:true,bridges:[["M154 142 L178 132",0]],next:"M197 143 L159 121"})),
      check("Tuck the end under the diagonal crossing you just made. Pull both ends snug. The two wraps should sit side by side. Don’t rely on this hitch when it can roll or loosen.", S(cloveDone,[117,113],{post:true,bridges:[["M181 131 L157 141",0]]})),
    ],
  },
  {
    id: "round-turn", name: "Round Turn & Two Half Hitches", group: "hitch", aliases: "post rail ring half hitch", use: "Fasten a line to a ring or post.", source: guide + "round-turn-two-half-hitches-knot",
    steps: [
      T("Take a round turn", "Pass the end around the post, then around once more. Keep the two wraps next to one another.", S(turn,[141,175],{post:true,next:"M135 179 Q97 150 111 105"})),
      T("Tie the first half hitch", "Cross the end over the longer part, take it around, and pull it back through its own opening.", S(hitchOne,[112,98],{post:true,bridges:[["M102 97 L124 97",0]]})),
      T("Tie a matching hitch", "Repeat the same move around the long part in the same direction, just outside the first hitch.", S(hitchDone,[51,116],{post:true,bridges:[["M148 97 L168 97",0],["M51 97 L68 97",0]]})),
      check("Pull the end snug and slide the hitches together toward the post. They should spiral the same way rather than mirror each other.", S(hitchDone,[51,116],{post:true,bridges:[["M148 97 L168 97",0],["M51 97 L68 97",0]]})),
    ],
  },
  {
    id: "larks-head", name: "Lark’s Head", group: "hitch", aliases: "cow hitch girth hitch macrame larks head", use: "Attach a doubled cord to a rail or ring.", source: guide + "girth-hitch-knot",
    steps: [
      T("Fold the cord in half", "Hold the fold, or bight, at the top. Keep the two loose ends hanging together.", S(cowFold,null,{next:"M179 55 Q180 33 180 21"})),
      T("Put the fold behind the rail", "Take the folded end behind the rail and bring the loop down over its front, leaving a gap for both loose ends.", S(cowUp,null,{post:"rail",next:"M179 147 L179 107"})),
      check("Pass both loose ends through the fold together. Pull evenly until the two wraps sit flat around the rail.", S(cowDone,null,{post:"rail",bridges:[["M146 144 Q180 152 215 144",0]]})),
    ],
  },
  {
    id: "slip-knot", name: "Slip Knot", group: "loop", aliases: "slipped overhand quick release knitting crochet adjustable loop", use: "A quick-release loop for starting yarn or cord.", source: guide + "slip-knot",
    steps: [
      T("Cross to make an opening", "Make a loose overhand-style loop: cross the short end over the long part without threading the tip through.", S(slipLoop,[222,157],{bridges:[["M176 121 Q187 106 196 91",0]]})),
      T("Push a fold through", "Fold a section of the short end back on itself. Push that fold through the opening, leaving the very tip outside.", S(slipDone,[230,193],{bridges:[["M169 123 Q178 116 185 106",0],["M195 153 Q194 133 202 119",0]],next:"M219 110 Q215 88 198 74"})),
      check("Hold the new loop while you pull the long part to snug the knot. Tug the short end to confirm it releases.", S(slipDone,[230,193],{bridges:[["M169 123 Q178 116 185 106",0],["M195 153 Q194 133 202 119",0]]})),
    ],
  },
  {
    id: "double-overhand", name: "Double Overhand", group: "stopper", aliases: "barrel double stopper bulky",
    use: "A chunkier stopper made with an extra turn.", source: guide + "double-overhand-stopper-knot",
    steps: [
      T("Make a loop", "Cross the short end over the long part and leave the loop loose.", S(overLoop,[224,165],{next:"M230 173 Q259 145 216 110"})),
      T("Wrap twice", "Bring the short end through the loop, then around and through the same opening a second time in the same direction.",
        S("M38 175 C92 175 143 164 183 125 C232 74 212 35 168 38 C115 40 118 107 159 133 C205 164 261 162 253 123 C245 97 194 90 166 113 C139 136 151 174 196 174 C233 174 254 152 235 129 Q216 106 178 125 L147 155",
        [147,155],{bridges:[["M169 136L192 151",0],["M233 128L215 117",0]],next:"M143 160 L128 172"})),
      check("Dress the two turns next to each other and pull the ends apart. The extra turn should make the stopper noticeably bulkier.",
        S("M40 167 C98 166 146 158 181 112 C206 77 191 55 169 55 C134 55 128 94 154 118 C177 139 217 159 234 137 C252 116 206 94 174 113 C145 130 144 156 178 166 C211 176 241 161 230 141 C213 119 171 123 139 171",
        [139,171],{bridges:[["M152 116L173 132",0],["M199 104L220 110",0],["M186 127L159 146",0]]})),
    ],
  },
  {
    id: "half-hitch", name: "Half Hitch", group: "hitch", aliases: "single half hitch around a post practice",
    use: "A building block of other hitches.", source: guide + "half-hitch-knot",
    steps: [
      T("Go around the post", "Pass the short end around the post and bring it back toward the long part.",
        S("M34 80 H219 C249 80 250 112 219 118 C184 128 146 158 101 158",[101,158],{post:true,next:"M98 152 Q56 134 85 104"})),
      T("Make the tuck", "Take the short end across and behind the long part, then pass it through the small loop you just made.",
        S("M34 80 H219 C249 80 250 112 219 118 C184 128 146 158 101 158 C61 158 54 131 76 105 C100 76 135 62 140 93 C143 112 121 124 96 118 L83 115",[83,115],{post:true,bridges:[["M110 80H146",0]]})),
      check("Pull the end snug. A single half hitch is a practice step, not a reliable way to secure a load.",
        S("M34 80 H219 C249 80 250 112 219 118 C176 125 144 151 114 138 C88 128 89 98 108 83 C128 65 152 72 146 95 C141 116 118 115 101 105 L89 98",[89,98],{post:true,bridges:[["M108 80H135",0]]})),
    ],
  },
];

export function findKnots(query, category = "all") {
  const words = query.toLowerCase().normalize("NFKD").replace(/[’']/g, "").trim().split(/\s+/).filter(Boolean);
  return knots.filter(knot => (category === "all" || knot.group === category) && words.every(word =>
    (knot.name + " " + knot.aliases + " " + knot.use).toLowerCase().replace(/[’']/g, "").includes(word)));
}
