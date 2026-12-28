"""Build a little-endian decimetre surface from Copernicus GLO-30 point grids.
Run from the project root with Python 3, numpy and Pillow. Optional comparison
uses the original 119 Terrarium tiles. No network access during game play.
"""
from pathlib import Path
import json, hashlib, urllib.request, sys, tempfile
import numpy as np
from PIL import Image

cache = Path(next((a for a in sys.argv[1:] if a != '--foothills'), '.terrain-cache'))
cache.mkdir(exist_ok=True)
# An optional coarser ring reaches the next ranges beyond the playable map.
# Bake it independently so the released elevation file stays byte-identical.
outer = '--foothills' in sys.argv[1:]
checksums = {
    (34, 107): 'a62d3e7c8b10e767b662a9b10f016168',
    (33, 107): 'e50e5639dbc7e5547a2ef0a1422e28f2',
    (34, 108): 'b578850485787f86baf5d2461a2592be',
    (33, 108): 'c66f738d93f65c691b1ff5cb04df5f86',
}


def dem_tile(lat, lon):
    name = f'Copernicus_DSM_COG_10_N{lat}_00_E{lon}_00_DEM'
    path = cache / (name + '.tif')
    expected = checksums[lat, lon]
    if not path.exists():
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            download = Path(tmp) / path.name
            urllib.request.urlretrieve(f'https://copernicus-dem-30m.s3.amazonaws.com/{name}/{path.name}', download)
            if hashlib.md5(download.read_bytes()).hexdigest() != expected:
                raise ValueError(f'Unexpected source version or incomplete download: {path}')
            download.replace(path)
    elif hashlib.md5(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Unexpected cached elevation tile: {path}')
    with Image.open(path) as im:
        assert im.size == (3600, 3600) and im.tag_v2[33922][3:5] == (lon, lat+1)
        return np.array(im)


tiles = []
for lat in (34, 33):
    west = dem_tile(lat, 107)
    if outer:
        # Equal coverage east and west of 107.60°. Leave four posts beyond
        # the final sample on each side that has a neighbouring tile.
        rows = slice(2300, None) if lat == 34 else slice(None, 1301)
        east = dem_tile(lat, 108)
        tiles.append(np.concatenate((west[rows], east[rows, :725]), axis=1))
    else:
        tiles.append(west[-432:] if lat == 34 else west[:433])
if outer:
    # Reduce after joining the tiles so footprints near 34°N and 108°E
    # sample both sides. Retain ridge silhouettes at this resolution.
    surface = np.concatenate(tiles)
    rows = np.arange(4, surface.shape[0], 9)
    cols = np.arange(0, surface.shape[1], 9)
    peaks = surface[np.ix_(rows, cols)].copy()
    for y in range(-4, 5):
        for x in range(-4, 5):
            patch = surface[np.ix_(rows+y, np.maximum(0, cols+x))]
            np.maximum(peaks, patch, out=peaks)
    assert peaks.shape == (289, 481) and np.isfinite(peaks).all() and peaks.min() > 0
    out = Path('public/art/foothills.bin')
    with tempfile.TemporaryDirectory(dir=out.parent) as tmp:
        grid = Path(tmp) / out.name
        np.rint((peaks-2000)*10).astype('<i2').tofile(grid)
        grid.replace(out)
    print('GLO30 periphery', peaks.shape, peaks.min(), peaks.max(), out.stat().st_size)
    sys.exit(0)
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
