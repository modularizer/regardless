// A small orthographic 3D renderer: authored centerlines become braided,
// lit tubes. Axial lift makes the actual upper strand occlude the lower one.
const svgNS = "http://www.w3.org/2000/svg";
const TAU = Math.PI * 2;
const cache = new WeakMap();
const limit = (x, low, high) => Math.max(low, Math.min(high, x));
const cross = (a, b) => a.x * b.y - a.y * b.x;
const vector = (a, b) => ({ x: b.x-a.x, y: b.y-a.y });
const dot = (a, b) => a.x*b.x + a.y*b.y;

function ropePath(d, interval) {
  const path = document.createElementNS(svgNS, "path");
  path.setAttribute("d", d);
  const length = path.getTotalLength();
  const count = Math.max(2, Math.ceil(length / interval));
  return Array.from({length: count+1}, (_, i) => {
    const s=i*length/count, p=path.getPointAtLength(s);
    return {x:p.x,y:p.y,s,depth:0};
  });
}
function intersection(a,b,c,d) {
  if (Math.max(a.x,b.x)+1<Math.min(c.x,d.x) || Math.max(c.x,d.x)+1<Math.min(a.x,b.x) ||
      Math.max(a.y,b.y)+1<Math.min(c.y,d.y) || Math.max(c.y,d.y)+1<Math.min(a.y,b.y)) return null;
  const u=vector(a,b),v=vector(c,d), delta=vector(a,c), denominator=cross(u,v);
  if (Math.abs(denominator)<1e-5) return null;
  const t=cross(delta,v)/denominator, w=cross(delta,u)/denominator;
  if (t<0 || t>=1 || w<0 || w>=1) return null;
  return { point:{x:a.x+t*u.x,y:a.y+t*u.y}, a:a.s+t*(b.s-a.s), b:c.s+w*(d.s-c.s), u, v };
}
function guideScore(guides, which, crossing, direction) {
  let best=Infinity;
  const norm = Math.hypot(direction.x,direction.y);
  for (const [guide, color] of guides) {
    if (color!==which) continue;
    for(let i=1;i<guide.length;i++) {
      const p=guide[i], g=vector(guide[i-1],p);
      const distance=Math.hypot(p.x-crossing.x,p.y-crossing.y);
      const angle=Math.abs(dot(g,direction))/(Math.hypot(g.x,g.y)*norm);
      if (angle>=.61) best=Math.min(best,distance+(1-angle)*25);
    }
  }
  return best;
}
function relief(paths, guides, radius) {
  const crossings=[];
  for(let k=0;k<paths.length;k++) for(let j=k;j<paths.length;j++) {
    const a=paths[k], b=paths[j];
    for(let i=0;i<a.length-1;i++) for(let l=k===j?i+2:0;l<b.length-1;l++) {
      if(k===j && b[l].s-a[i].s<radius*4) continue;
      const hit=intersection(a[i],a[i+1],b[l],b[l+1]);
      if (!hit || crossings.some(x=>x.k===k&&x.l===j&&Math.abs(x.a-hit.a)<2&&Math.abs(x.b-hit.b)<2)) continue;
      const sa=guideScore(guides,k,hit.point,hit.u), sb=guideScore(guides,j,hit.point,hit.v);
      // Keep the authored bridge direction whenever it identifies a strand.
      const front= Math.min(sa,sb)<19 ? sa<sb : k===j && crossings.length%2===1;
      crossings.push({...hit,k,l:j,front});
    }
  }
  for(const {a,b,k,l,front} of crossings) {
    for(const [idx,at,sign] of [[k,a,front?1:-1],[l,b,front?-1:1]]) {
      for(const p of paths[idx]) {
        const t=Math.abs(p.s-at)/(radius*3.35);
        if (t<1) p.depth += sign*radius*1.23*(Math.cos(t*Math.PI)+1)/2;
      }
    }
  }
  for(const path of paths) for(const p of path) p.depth=limit(p.depth,-radius*1.5,radius*1.5);
}
function tubes(path, radius, base, post) {
  const sides=16;
  const rings=path.map((p,i) => {
    const tangent=vector(path[Math.max(0,i-1)],path[Math.min(path.length-1,i+1)]);
    const len=Math.hypot(tangent.x,tangent.y)||1, nx=-tangent.y/len, ny=tangent.x/len;
    return Array.from({length:sides},(_,f)=>{
      const angle=f*TAU/sides, twist=3*angle-p.s*.59;
      const hill=Math.cos(twist), swell=radius*(1+.1*hill);
      const c=Math.cos(angle), z=Math.sin(angle);
      return { x:p.x+nx*c*swell, y:p.y+ny*c*swell,
        z:p.depth+z*swell, n:{x:nx*c,y:ny*c,z}, angle, s:p.s, hill };
    });
  });
  const faces=[];
  for(let i=1;i<rings.length;i++) for(let k=0;k<sides;k++) {
    const next=(k+1)%sides;
    const points=[rings[i-1][k],rings[i-1][next],rings[i][next],rings[i][k]];
    const n=points.reduce((a,p)=>({x:a.x+p.n.x*.25,y:a.y+p.n.y*.25,z:a.z+p.n.z*.25}),{x:0,y:0,z:0});
    if(n.z<-.22) continue;
    const s=(path[i-1].s+path[i].s)/2;
    const angle=(k+.5)*TAU/sides;
    const ply=Math.cos(3*angle-s*.59), fiber=Math.sin(13*angle-s*1.7)*Math.cos(s*1.12)+.5*Math.sin(27*angle+s*.55);
    const light=Math.max(0,n.x*(-.43)+n.y*(-.54)+n.z*.77);
    const l=.41+.62*light+.10*ply+.027*fiber;
    let z=points.reduce((a,p)=>a+p.z*.25,0);
    const y=path[i].y;
    if(post==="rail" && y>68 && y<85 && Math.abs(path[i].x-180)>28) z-=25;
    const rgb=base.map((channel,j)=>Math.round(limit(channel*l + light*(j===2?13:16),0,255)));
    faces.push({points,z,color:"rgb("+rgb.join(",")+")"});
  }
  for(const [i,j] of [[0,1],[path.length-1,path.length-2]]) {
    const cap=rings[i], p=path[i], before=path[j], dx=p.x-before.x, dy=p.y-before.y;
    const len=Math.hypot(dx,dy)||1, outward={x:dx/len,y:dy/len};
    const depth=p.depth+radius*.94;
    const strandTip=cap.map(v=>({x:v.x+outward.x*(.15+.18*v.n.z),y:v.y+outward.y*(.15+.18*v.n.z)}));
    // Project a slight bevel instead of the dark square cut made by a bare tube.
    for(let arc=0;arc<cap.length;arc++) {
      const idx=(arc+1)%cap.length, a=cap[arc],b=cap[idx];
      const angle=(arc+.5)*TAU/cap.length, crown=Math.max(0,Math.sin(angle));
      const c=base.map(x=>Math.round(x*(.64+.25*crown)));
      faces.push({points:[strandTip[arc],strandTip[idx],{x:p.x+outward.x*.8,y:p.y+outward.y*.8}],
        color:"rgb("+c.join(",")+")",z:depth+(a.z+b.z)*.03});
    }
  }
  return faces;
}
function groundShadow(ctx,path,radius) {
  ctx.save();
  ctx.strokeStyle="#06111c58";
  ctx.lineWidth=radius*2.05;
  ctx.lineCap="round";
  ctx.lineJoin="round";
  ctx.shadowColor="#06111c98";
  ctx.shadowBlur=4;
  ctx.shadowOffsetY=2;
  ctx.beginPath();
  path.forEach((p,i)=>i?ctx.lineTo(p.x+1,p.y+2):ctx.moveTo(p.x+1,p.y+2));
  ctx.stroke();
  ctx.restore();
}
function anchor(ctx, kind) {
  const rail = kind==="rail";
  const x=rail?30:151, y=rail?65:22, width=rail?300:65, height=rail?35:192;
  const cream=rail?ctx.createLinearGradient(0,y,0,y+height):ctx.createLinearGradient(x,0,x+width,0);
  cream.addColorStop(0,"#243c50");
  cream.addColorStop(.28,"#7b9bae");
  cream.addColorStop(.52,"#527385");
  cream.addColorStop(1,"#1a2b3c");
  ctx.fillStyle=cream;
  ctx.beginPath();ctx.roundRect(x,y,width,height,9);ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.lineWidth=.5;
  for(let i=4;i<(rail?height:width);i+=2.8) {
    ctx.strokeStyle=i%3>1?"#bcd9e143":"#15263766";
    ctx.beginPath();
    if(rail){ctx.moveTo(x+3,y+i);ctx.bezierCurveTo(x+width*.4,y+i+1,x+width*.6,y+i-2,x+width-2,y+i);}
    else {ctx.moveTo(x+i,y+2);ctx.bezierCurveTo(x+i+2,y+height*.4,x+i-1,y+height*.6,x+i,y+height-2);}
    ctx.stroke();
  }
  ctx.restore();
}
/** Return a fresh drawable canvas. Cache the expensive paint by authored step and size. */
export function renderKnotRope(drawing, detail = false) {
  const canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d");
  if(!ctx) return null;
  const scale=detail?2:1.15;
  canvas.width=Math.round(360*scale);
  canvas.height=Math.round(234*scale);
  canvas.className="knot-rope-canvas";
  canvas.setAttribute("aria-hidden","true");
  const key=detail?"detail":"mini";
  let images=cache.get(drawing);
  if(images?.[key]) { ctx.drawImage(images[key],0,0); return canvas; }
  ctx.scale(scale,scale);
  const step=detail?2:3.25, radius=6.3;
  const paths=[ropePath(drawing.rope,step)];
  if(drawing.second) paths.push(ropePath(drawing.second,step));
  const guides=drawing.bridges.map(([path,color])=>[ropePath(path,2),color]);
  relief(paths,guides,radius);
  if(drawing.post) anchor(ctx,drawing.post);
  for(const path of paths) groundShadow(ctx,path,radius);
  const faces=paths.flatMap((path,i)=>tubes(path,i?radius*.84:radius,i?[117,181,216]:[220,203,178],drawing.post))
    .sort((a,b)=>a.z-b.z);
  let frontAnchor=!drawing.post || drawing.post!=="rail";
  ctx.lineWidth=.33;
  for(const face of faces) {
    if(!frontAnchor && face.z>-11) { anchor(ctx,"rail");frontAnchor=true; }
    ctx.fillStyle=ctx.strokeStyle=face.color;
    ctx.beginPath();
    face.points.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));
    ctx.closePath();ctx.fill();ctx.stroke();
  }
  // Cache pixels, not live DOM; thumbnail and lesson can independently mount the same state.
  const raster=document.createElement("canvas");
  raster.width=canvas.width;raster.height=canvas.height;
  raster.getContext("2d").drawImage(canvas,0,0);
  if(!images) { images={};cache.set(drawing,images); }
  images[key]=raster;
  return canvas;
}
