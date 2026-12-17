#!/usr/bin/env node
// Owns the page where the owner watches every living 2D character move before it goes into the game.
//
// Usage: node motion-board.mjs --dir public/sprites[,public/puppets] [--only id,id] [--content content/game-content.json] --out .work/motion-board.html
// A folder holds what render_sprites.py filmed in Blender or what rig2d.py cut; both play here as in the game.
// Exit codes: 0 written, 2 usage
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const dir = arg("dir");
const out = arg("out");
const dirs = dir ? dir.split(",") : [];
if (!dirs.length || !out || !dirs.every((d) => existsSync(d))) {
  console.error("usage: node motion-board.mjs --dir <sprites or puppets folder>[,<folder>] [--only id,id] [--content content/game-content.json] --out <page.html>");
  process.exit(2);
}

/** One code for everything that decides how a character looks and moves. The gate compares it. */
export const codeOf = (folder, id) => createHash("sha256").update(readFileSync(join(folder, `${id}.json`))).update(readFileSync(join(folder, `${id}.png`))).digest("hex").slice(0, 12);

const only = arg("only")?.split(",");
const found = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".json") && existsSync(join(d, f.replace(/json$/, "png")))).map((f) => ({ id: f.slice(0, -5), folder: d })));
const ids = found.map((f) => f.id).filter((id) => !only || only.includes(id));
const folderOf = (id) => found.find((f) => f.id === id).folder;
const content = arg("content") && existsSync(arg("content")) ? JSON.parse(readFileSync(arg("content"), "utf8")) : null;
const cast = ids.map((id) => {
  const asset = content?.assets?.find((a) => a.id === id);
  return { id, name: asset?.name ?? id.replace(/^(char|en|boss|npc|pet)_/, "").replace(/_/g, " "), data: JSON.parse(readFileSync(join(folderOf(id), `${id}.json`), "utf8")), png: `data:image/png;base64,${readFileSync(join(folderOf(id), `${id}.png`)).toString("base64")}` };
});
const runtime = ["puppet.mjs", "sprites.mjs"].map((f) => readFileSync(join(HERE, "..", "templates", f), "utf8").replace(/^export (const|class)/gm, "$1")).join("\n");

const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Motion board</title>
<style>
:root{--ground:#8fc9a0;--sky:#d9f1ea;--ink:#20312a;--card:#fff;--act:#2f7d57}
*{box-sizing:border-box}body{margin:0;background:var(--sky);color:var(--ink);font:16px/1.45 system-ui,sans-serif}
header{padding:18px 20px 6px}h1{font-size:22px;margin:0 0 4px}p{margin:0 0 8px;max-width:70ch}
nav{position:sticky;top:0;z-index:2;background:var(--sky);padding:8px 20px;display:flex;flex-wrap:wrap;gap:8px;border-bottom:1px solid #b6d8c6}
button{font:600 15px system-ui;min-height:44px;padding:0 16px;border-radius:10px;border:2px solid var(--act);background:var(--card);color:var(--act);cursor:pointer}
button:hover{background:#eaf6ef}button[aria-pressed=true]{background:var(--act);color:#fff}button:focus-visible{outline:3px solid #e8a200;outline-offset:2px}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px;padding:14px 20px 40px}
figure{margin:0;background:linear-gradient(#eefaf5 0 74%,var(--ground) 74%);border-radius:14px;overflow:hidden;border:1px solid #b6d8c6;cursor:pointer}
canvas{display:block;width:100%;aspect-ratio:1}figcaption{background:var(--card);padding:8px 12px;font-weight:600;text-transform:capitalize}
</style></head><body><header><h1>Motion board</h1><p>Every character moves here exactly as it will in the game. Pick a move for all of them, or click one character to see its attack.</p></header>
<nav id="nav"></nav><main id="main"></main>
<script type="module">
${runtime}
const CAST=${JSON.stringify(cast)};
const SHOW=[["idle","Stand"],["walk","Walk"],["attack","Attack"],["skill","Skill"],["hurt","Hit"],["fall","Defeat"],["win","Win"],["appear","Enter"]];
for(const c of CAST)if(c.data.tool==="render_sprites.py")for(const k of Object.keys(c.data.anims))if(!SHOW.some(s=>s[0]===k))SHOW.push([k,k.replace(/^(skill|pose):/,(_,w)=>w==="skill"?"Skill: ":"Pose: ")]);
const SIZE=560;let mode="idle",slow=1;const actors=[];
const PLAIN=["idle","walk","attack","skill","hurt","fall","win","appear"];
async function sheetActor(c,fig,cv){
 const g=cv.getContext("2d");const img=new Image();img.src=c.png;await img.decode();
 const p=new Sprites(c.data);const[W,H]=c.data.frame,[ax,ay]=c.data.anchor;const sc=Math.min(SIZE*.62/p.height,SIZE*.9/W);let wait=0;
 const a={p,id:c.id,draw(){g.clearRect(0,0,SIZE,SIZE);const[sx,sy,sw,shh]=c.data.shade,gx=SIZE/2,gy=SIZE*.74,up=Math.min(.45,-p.root.y/p.height),w=c.data.size[0]*sc*.9*(1-up);
  g.globalAlpha=1-up;g.drawImage(img,sx,sy,sw,shh,gx-w/2,gy-w*.1,w,w*.2);g.globalAlpha=1;const[fx,fy]=c.data.frames[p.frame];g.drawImage(img,fx,fy,W,H,gx-ax*sc,gy-ay*sc,W*sc,H*sc)},
  set(m){wait=0;p.act=null;const k=p.find(m);a.mode=k?m:"idle";p.play(k&&(p.data.anims[k].loop||["idle","walk","run","win"].includes(k))?m:"idle")},mode:"idle",
  tick(dt){const m=a.mode,k=p.find(m),once=k&&!(p.data.anims[k].loop||["idle","walk","run","win"].includes(k));if(once&&(!p.act||p.act.over)){wait-=dt;if(wait<=0){p.play(m);wait=m==="fall"||m.startsWith("pose:")?.7:.55}}p.step(dt);a.draw()}};
 fig.onclick=()=>{a.set("attack");setTimeout(()=>a.set(mode),2600)};actors.push(a)}
const VS="attribute vec4 p;uniform vec3 c;varying vec2 v;void main(){v=p.zw;gl_Position=vec4((p.x*c.x+c.y),(-p.y*abs(c.x)+c.z),0.,1.);}",FS="precision mediump float;uniform sampler2D t;varying vec2 v;void main(){gl_FragColor=texture2D(t,v);}";
async function actor(c,i){
 const fig=document.createElement("figure"),cv=document.createElement("canvas"),cap=document.createElement("figcaption");cv.width=cv.height=SIZE;cap.textContent=c.name;fig.append(cv,cap);main.append(fig);
 if(c.data.tool==="render_sprites.py")return sheetActor(c,fig,cv);
 const work=document.createElement("canvas");const gl=cv.getContext("webgl",{premultipliedAlpha:true,antialias:true,preserveDrawingBuffer:true});
 const img=new Image();img.src=c.png;await img.decode();
 const sh=(k,s)=>{const o=gl.createShader(k);gl.shaderSource(o,s);gl.compileShader(o);return o};const pr=gl.createProgram();gl.attachShader(pr,sh(gl.VERTEX_SHADER,VS));gl.attachShader(pr,sh(gl.FRAGMENT_SHADER,FS));gl.linkProgram(pr);gl.useProgram(pr);
 gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,img);for(const[a,b]of[[gl.TEXTURE_MIN_FILTER,gl.LINEAR],[gl.TEXTURE_MAG_FILTER,gl.LINEAR],[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE]])gl.texParameteri(gl.TEXTURE_2D,a,b);
 const p=new Puppet(c.data,{seed:i+1});const ix=[];for(let q=0;q<p.quads.length;q+=4){const[a,b,d,e]=p.quads.slice(q,q+4);ix.push(a,b,d,d,b,e)}
 gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,gl.createBuffer());gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,new Uint16Array(ix),gl.STATIC_DRAW);const vb=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,vb);
 gl.enableVertexAttribArray(0);gl.bindAttribLocation(pr,0,"p");gl.vertexAttribPointer(gl.getAttribLocation(pr,"p"),4,gl.FLOAT,false,0,0);gl.enable(gl.BLEND);gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);gl.viewport(0,0,SIZE,SIZE);
 const[s0,s1,sw,shh]=c.data.shade,[W,H]=c.data.sheet;const u=gl.getUniformLocation(pr,"c");
 const scale=Math.min(1.12/p.height,1.3/c.data.size[0]);let wait=0;
 const a={p,id:c.id,draw(){gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);const f=p.fwd>0?1:-1;gl.uniform3f(u,scale*f,0,-.52);
  const w=c.data.size[0]*.42*Math.max(.55,1+p.root.y/p.height*.8),h=w*.2,x=p.middle;const sq=[x-w,-h,s0/W,s1/H,x+w,-h,(s0+sw)/W,s1/H,x-w,h,s0/W,(s1+shh)/H,x+w,h,(s0+sw)/W,(s1+shh)/H];
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([sq[0],sq[1],sq[2],sq[3],sq[4],sq[5],sq[6],sq[7],sq[8],sq[9],sq[10],sq[11],sq[4],sq[5],sq[6],sq[7],sq[12],sq[13],sq[14],sq[15],sq[8],sq[9],sq[10],sq[11]]),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,6);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(p.points),gl.DYNAMIC_DRAW);gl.drawElements(gl.TRIANGLES,ix.length,gl.UNSIGNED_SHORT,0)},
  set(m){wait=0;p.act=null;m=PLAIN.includes(m)?m:"idle";p.play(m==="walk"||m==="win"?m:"idle");a.mode=m},mode:"idle",
  tick(dt){const m=a.mode;if(m!=="idle"&&m!=="walk"&&m!=="win"){if(!p.act||p.act.over){wait-=dt;if(wait<=0){p.play(m);wait=m==="fall"?.7:.55}}}p.step(dt);a.draw()}};
 fig.onclick=()=>{a.set("attack");setTimeout(()=>a.set(mode),2600)};actors.push(a)}
for(const[k,label]of SHOW){const b=document.createElement("button");b.textContent=label;b.setAttribute("aria-pressed",k===mode);b.onclick=()=>{mode=k;for(const o of nav.children)if(o.dataset.k)o.setAttribute("aria-pressed",o===b);actors.forEach(a=>a.set(k))};b.dataset.k=k;nav.append(b)}
const sb=document.createElement("button");sb.textContent="Slow motion";sb.setAttribute("aria-pressed",false);sb.onclick=()=>{slow=slow===1?.25:1;sb.setAttribute("aria-pressed",slow!==1)};nav.append(sb);
for(let i=0;i<CAST.length;i++)await actor(CAST[i],i);
let last=performance.now(),run=true;const loop=(n)=>{if(run){const dt=Math.min(.05,(n-last)/1000)*slow;for(const a of actors)a.tick(dt)}last=n;requestAnimationFrame(loop)};requestAnimationFrame(loop);
// for film strips: freeze the clock and step it by hand
window.board={ids:CAST.map(c=>c.id),freeze(){run=false},strip(id,clip,from,n,gap){run=false;const a=actors.find(x=>x.id===id),p=a.p;p.act=null;p.base={name:"idle",t:0};p.last=null;if(p.trail)p.trail.length=0;for(let i=0;i<20;i++)p.step(1/60);p.play(clip);const c=document.createElement("canvas");c.width=n*SIZE*.5;c.height=SIZE*.5;const g=c.getContext("2d");g.fillStyle="#cfe6da";g.fillRect(0,0,c.width,c.height);let t=0;for(let k=0;k<n;k++){const want=from+k*gap;while(t<want-1e-6){const d=Math.min(1/60,want-t);p.step(d);t+=d}if(k===0&&from===0)p.step(1e-4);a.draw();g.drawImage(a.canvas??document.querySelectorAll("canvas")[actors.indexOf(a)],k*SIZE*.5,0,SIZE*.5,SIZE*.5)}return c.toDataURL("image/png")}};
</script></body></html>`;
mkdirSync(dirname(resolve(out)), { recursive: true });
writeFileSync(out, page);
const book = join(dirname(resolve(out)), "motion-board.json");
const before = existsSync(book) ? JSON.parse(readFileSync(book, "utf8")) : {};
writeFileSync(book, JSON.stringify({ ...before, ...Object.fromEntries(ids.map((id) => [id, codeOf(folderOf(id), id)])) }, null, 1) + "\n");
console.log(`MOTION-BOARD ${out}: ${ids.length} characters, ${(page.length / 1048576).toFixed(1)} MB - give it to the owner and wait for their yes`);
