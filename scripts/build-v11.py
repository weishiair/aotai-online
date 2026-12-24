"""Build a little-endian decimetre surface from Copernicus GLO-30 point grids.
Run from the project root with Python 3, numpy and Pillow. Optional comparison
uses the original 119 Terrarium tiles. No network access during game play.
"""
from pathlib import Path
import json, hashlib, urllib.request, sys
import numpy as np
from PIL import Image

cache = Path(sys.argv[1] if len(sys.argv)>1 else '.terrain-cache')
cache.mkdir(exist_ok=True)
tiles=[]
for lat,md5 in [(34,'a62d3e7c8b10e767b662a9b10f016168'),(33,'e50e5639dbc7e5547a2ef0a1422e28f2')]:
    name=f'Copernicus_DSM_COG_10_N{lat}_00_E107_00_DEM'
    f=cache/(name+'.tif')
    if not f.exists():
        urllib.request.urlretrieve(f'https://copernicus-dem-30m.s3.amazonaws.com/{name}/{name}.tif', f)
    if hashlib.md5(f.read_bytes()).hexdigest()!=md5:
        raise ValueError(f'Unexpected source version or incomplete download: {f}')
    with Image.open(f) as im:
        assert im.size==(3600,3600) and im.tag_v2[33922][3:5]==(107.,lat+1.)
        tiles.append(np.array(im)[-432:] if lat==34 else np.array(im)[:433])
source=np.concatenate(tiles)[:,900:3421]
assert source.shape==(865,2521) and np.isfinite(source).all() and source.min()>0
def sample(g,u,v):
    x=u*(g.shape[1]-1)
    y=v*(g.shape[0]-1)
    i=np.minimum(x.astype(int),g.shape[1]-2)
    j=np.minimum(y.astype(int),g.shape[0]-2)
    a,b=x-i,y-j
    return ((1-a)*g[j,i]+a*g[j,i+1])*(1-b)+((1-a)*g[j+1,i]+a*g[j+1,i+1])*b

# Keep the 1 arc-second source intact in memory, resample to a dyadic grid for LOD.
cols,rows=2049,1025
grid=sample(source,np.linspace(0,1,cols),np.linspace(0,1,rows)[:,None])
out=Path('public/shared/qinling-v11.bin')
np.rint((grid-2000)*10).astype('<i2').tofile(out)
print('GLO30',source.shape,source.min(),source.max(),grid.shape,grid.min(),grid.max(),out.stat().st_size)
grid=np.fromfile(out,'<i2').reshape(rows,cols).astype(np.float64)/10+2000
legacy=np.fromfile('public/shared/terrain.bin','<f4').reshape(256,512)*10+2000
lon=np.linspace(0,1,2521)
lat=np.linspace(0,1,865)[:,None]
for name,data in [('v1',legacy),('v1.1',grid)]:
    diff=abs(sample(data,lon,lat)-source)
    print('relative to Copernicus',name,'MAE',diff.mean(),'P95',np.percentile(diff,95))
if Path('.terrain-cache/13-6536-3269.png').exists():
    canvas=np.empty((7*256,17*256),np.float32)
    for i in range(17):
        for j in range(7):
            rgb=np.asarray(Image.open(f'.terrain-cache/13-{6536+i}-{3269+j}.png').convert('RGB'),np.float32)
            canvas[j*256:(j+1)*256,i*256:(i+1)*256]=rgb[:,:,0]*256+rgb[:,:,1]+rgb[:,:,2]/256-32768
    x=((107.25+.7*lon+180)/360*8192-6536)*256-.5
    y=(((1-np.arcsinh(np.tan(np.radians(34.12-.24*lat)))/np.pi)*4096-3269)*256)-.5
    aws=sample(canvas,x/(canvas.shape[1]-1),y/(canvas.shape[0]-1))
    print('GLO30 vs Terrarium MAE,median signed,P95',abs(aws-source).mean(),np.median(source-aws),np.percentile(abs(aws-source),95))
    for data in [aws,source]:
        print('relief (P90 adjacent height difference)',np.percentile(abs(np.diff(data)),90))
wps=json.loads(Path('public/shared/route-data.js').read_text().split('export const WAYPOINTS = ')[1].split(';')[0])
for w in wps:
    print(w['name'],w['alt'],round(float(sample(grid,np.array(w['x']/2400+.5),np.array(w['z']/1200+.5)))))
