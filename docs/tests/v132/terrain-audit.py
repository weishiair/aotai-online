"""v1.3.2 horizontal game route. Run at project root, optional external data with --tiles."""
import json, subprocess,sys
from pathlib import Path
import numpy as np
from scipy.ndimage import map_coordinates
base=Path('public/shared')
js="""
import {ROUTE_LENGTH,ALT_SCALE,routePointByDist,WORLD_W,WORLD_D,worldYToAlt} from './public/shared/mountain.js'
import {marks} from './public/shared/progress.js'
import {heightAt,initHeightField,LAKE_CENTER,LAKE_WATER_Y} from './public/shared/height.js'
import {readFile} from 'node:fs/promises'
const buf=await readFile('./public/shared/qinling-v11.bin')
await initHeightField(buf.buffer.slice(buf.byteOffset,buf.byteOffset+buf.length))
const points=[]
for(let s=0;s*10<ROUTE_LENGTH*ALT_SCALE;s++) {
 const {x,z}=routePointByDist(s*10/ALT_SCALE)
 points.push([s*10,x*ALT_SCALE,z*ALT_SCALE,worldYToAlt(heightAt(x,z))])
}
const lake=[0,12,20,33].map(r=>Array.from({length:72},(_,i)=>{
 const t=i*Math.PI/36, x=LAKE_CENTER.x+r*Math.sin(t), z=LAKE_CENTER.z+r*Math.cos(t)
 return [x*ALT_SCALE,z*ALT_SCALE,worldYToAlt(heightAt(x,z))]
}))
console.log(JSON.stringify({width:WORLD_W*ALT_SCALE,depth:WORLD_D*ALT_SCALE,marks:marks.map(m=>m*ALT_SCALE),points,lake,water:worldYToAlt(LAKE_WATER_Y)}))
"""
view=json.loads(subprocess.check_output(['node','--input-type=module','-e',js]))
s,x,z,y=np.array(view['points']).T
w,d=view['width'],view['depth']
m=view['marks']
mid=(s>=m[4])&(s<=m[9])
grid=np.fromfile(base/'qinling-v11.bin',dtype='<i2').reshape(1025,2049)/10+2000
def dem(a,b):
 return map_coordinates(grid,[(b/d+.5)*1024,(a/w+.5)*2048],order=1,mode='nearest')
def terrarium():
 from PIL import Image
 canvas=np.empty((7*256,17*256),np.float32)
 for i in range(17):
  for j in range(7):
   tile=Path('.terrain-cache')/f'13-{6536+i}-{3269+j}.png'
   rgb=np.asarray(Image.open(tile).convert('RGB'),np.float32)
   canvas[j*256:(j+1)*256,i*256:(i+1)*256]=rgb[:,:,0]*256+rgb[:,:,1]+rgb[:,:,2]/256-32768
 def get(a,b):
  u=((107.60+.7*a/w+180)/360*8192-6536)*256-.5
  v=(((1-np.arcsinh(np.tan(np.radians(34-.24*b/d)))/np.pi)*4096-3269)*256)-.5
  return map_coordinates(canvas,[v,u],order=1)
 return get
def summary(get):
 h=get(x,z)
 print('median |DEM - game| mid (m)',round(float(np.median(abs(h[mid]-y[mid]))),1))
 print('fraction below 3000, mid',round(np.mean(h[mid]<3000),4))
 for radius in [250,500,1000]:
  theta=np.arange(72)*np.pi/36
  ring=get(x[:,None]+radius*np.cos(theta),z[:,None]+radius*np.sin(theta))
  delta=h-ring.mean(axis=1)
  print('radius',radius, 'samples >50m above / >50m below / rest',[(int(f.sum()),int((f&(delta>50)).sum()),int((f&(delta< -50)).sum()),int((f&(abs(delta)<=50)).sum())) for f in (mid,(s>=m[3])&(s<m[4]),(s>m[9])&(s<=m[12]))])
  i=3198
  print('31.98 km: center minus ring mean, higher count',round(float(delta[i])),int(np.sum(ring[i]>h[i])))
  if radius==500:
   for km in [8.87,16.72,18.94,21.39,24.74,27.28,31.98,34.66,37.8,42.44,43.5]:
    i=round(km*100)
    print(km,*[int(round(v)) for v in [y[i],h[i],ring[i].min(),ring[i].mean(),ring[i].max(),delta[i],np.sum(ring[i]>h[i])]])
if __name__=='__main__':
 print('Rows at 500 m = game km | game | DEM | min | mean | max | DEM minus ring mean (m) | number higher out of 72')
 print('Segments = middle | earlier ridge | later ridge')
 print('GLO-30, resampled in game')
 summary(dem)
 if '--tiles' in sys.argv:
  print('Terrarium z13')
  summary(terrarium())
 print('Water elevation (game metres)',view['water'])
 print('Game radius | base DEM range | runtime ground range | delta range (m)')
 for r,ring in zip([0,96,160,264],view['lake']):
  a,b,ground=np.array(ring).T
  raw=dem(a,b)
  print(r, *[(round(float(h.min()),1),round(float(h.max()),1)) for h in [raw,ground,ground-raw]])
