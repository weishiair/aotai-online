// Relief map of the *game* height field. Indexed-colour PNG, no external image assets.
import fs from 'node:fs';
import {deflateSync,crc32} from 'node:zlib';
import {GRID_COLS as w,GRID_ROWS as h,ALT_BASE,WORLD_W,WORLD_D} from '../../public/shared/mountain.js';
const bin=fs.readFileSync('public/shared/pass-v14.bin');
if (bin.length!==w*h*2) throw Error('Wrong height field');
const heights=Float32Array.from({length:w*h},(_,i)=>bin.readInt16LE(i*2)/10+ALT_BASE);
const raw=Buffer.alloc((w+1)*h);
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
for(let z=0;z<h;z++)for(let x=0;x<w;x++){
 const height=alt(x,z);
 const shade=lift(x,z,1)*.6+lift(x,z,4)*.28+lift(x,z,13)*.12;
 const contour=Math.floor(height/200)!==Math.floor(alt(x-1,z)/200)||Math.floor(height/200)!==Math.floor(alt(x,z-1)/200);
 const fade=clip(Math.min(z,h-1-z,x,w-1-x)/58,0,1);
 const band=clip(Math.round((height-1300)*fade/165),0,15);
 const tint=clip(Math.round(7+fade*(shade*10+(contour?1.75:0))),0,15);
 raw[1+z*(w+1)+x]=band*16+tint;
}
const u32=v=>{const b=Buffer.alloc(4);b.writeUInt32BE(v);return b};
const piece=(tag,data=Buffer.alloc(0))=>{
 const body=Buffer.concat([Buffer.from(tag),data]);
 return Buffer.concat([u32(data.length),body,u32(crc32(body))]);
};
const png=Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
 piece('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,3,0,0,0])])),
 piece('PLTE',palette),piece('IDAT',deflateSync(raw,{level:9})),piece('IEND')]);
fs.writeFileSync('public/art/traverse-relief.png',png);
console.log(w,h,'game relief',png.length,'bytes');
