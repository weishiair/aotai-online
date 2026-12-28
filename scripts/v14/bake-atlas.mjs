// Relief map of the *game* height field. Indexed-colour PNG, no external image assets.
import fs from 'node:fs';
import {deflateSync,crc32} from 'node:zlib';
import {GRID_COLS as w,GRID_ROWS as h,ALT_BASE,WORLD_W,WORLD_D} from '../../public/shared/mountain.js';
const bin=fs.readFileSync('public/shared/pass-v14.bin');
if (bin.length!==w*h*2) throw Error('Wrong height field');
const heights=Float32Array.from({length:w*h},(_,i)=>bin.readInt16LE(i*2)/10+ALT_BASE);
const step = Math.max(1, Math.round((w - 1) / 2048));
const ow = Math.floor((w - 1) / step) + 1, oh = Math.floor((h - 1) / step) + 1;
const raw=Buffer.alloc((ow+1)*oh);
const palette=Buffer.alloc(256*3);
const clip=(n,lo,hi)=>Math.min(hi,Math.max(lo,n));
const ramp=[[8,27,40],[11,39,48],[23,58,65],[39,69,79],[59,82,100],[93,113,125]];
for (let a=0;a<16;a++){
 const u=a/3,lo=Math.min(4,Math.floor(u)),t=u-lo;
 for (let s=0;s<16;s++){
   for(let c=0;c<3;c++){
     const base=ramp[lo][c]*(1-t)+ramp[lo+1][c]*t;
     palette[3*(16*a+s)+c]=clip(Math.round(base*(.46+.073*s)+.28*s),0,255);
   }
 }
}
const alt=(x,z)=>heights[clip(x,0,w-1)+clip(z,0,h-1)*w];
const lift=(x,z,r)=>{
 const dx=(alt(x+r,z)-alt(x-r,z))/(2*r*WORLD_W*8/(w-1));
 const dz=(alt(x,z+r)-alt(x,z-r))/(2*r*WORLD_D*8/(h-1));
 return (dx*.87+dz*.56+.37)/Math.sqrt(dx*dx+dz*dz+.68)-.45;
};
for(let oz=0;oz<oh;oz++)for(let ox=0;ox<ow;ox++){
 const x=ox*step, z=oz*step;
 const height=alt(x,z);
 const shade=lift(x,z,1)*.6+lift(x,z,4*step)*.28+lift(x,z,13*step)*.12;
 const contour=Math.floor(height/200)!==Math.floor(alt(x-step,z)/200)||Math.floor(height/200)!==Math.floor(alt(x,z-step)/200);
 const fade=clip(Math.min(oz,oh-1-oz,ox,ow-1-ox)/58,0,1);
 const band=clip(Math.round((height-1300)*fade/165),0,15);
 const tint=clip(Math.round(7+fade*(shade*10+(contour?1.75:0))),0,15);
 raw[1+oz*(ow+1)+ox]=band*16+tint;
}
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32BE(v);return b};
const piece=(tag,data=Buffer.alloc(0))=>{
 const body=Buffer.concat([Buffer.from(tag),data]);
 return Buffer.concat([u32(data.length),body,u32(crc32(body))]);
};
const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
 piece('IHDR',Buffer.concat([u32(ow),u32(oh),Buffer.from([8,3,0,0,0])])),
 piece('PLTE',palette),piece('IDAT',deflateSync(raw,{level:9})),piece('IEND')]);
fs.writeFileSync('public/art/traverse-relief.png',png);
console.log(ow,oh,'game relief from',w,'x',h,png.length,'bytes');
