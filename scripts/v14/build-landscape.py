"""Bake the imaginary v1.4 traverse. Run at repository root with NumPy and SciPy.

The v1.1 backdrop stays intact for classic saves. All controls below are invented
level-space points. Neither these controls nor the baked result is a GPS track.
"""
from pathlib import Path
import json
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicHermiteSpline
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

BASE = Path('public/shared')
W = .7 * 111320 * np.cos(np.deg2rad(34)) / 8
D = .24 * 110540 / 8
# x, z, design elevation (game m), crest roundness (scene units), optional landmark
# Controls are for the trail and for the mountain silhouette, not height labels.
controls = [
    (-2770,-824,1610,145,'village','塘口村','start'),
    (-2745,-766,1612,145),
    (-2731,-714,1628,140),
    (-2754,-657,1691,120),
    (-2722,-555,1820,92),
    (-2671,-512,1930,80),
    (-2682,-445,2010,75),
    (-2657,-374,2132,82,'shed','药棚营地','camp'),
    (-2618,-307,2146,78),
    (-2625,-235,2280,64),
    (-2590,-151,2410,52),
    (-2519,-79,2560,65),
    (-2549,32,2718,56),
    (-2490,129,2838,60),
    (-2470,211,2900,62,'camp2900','2900营地','camp'),
    (-2402,263,2938,44),
    (-2408,377,3120,31,'bonsai','盆景园','mark'),
    (-2362,424,3153,43),
    (-2309,516,3270,35,'baiqi','白起庙','mark'),
    (-2245,546,3250,51),
    (-2165,625,3401,66,'beacon','导航架','mark'),
    (-2115,719,3476,92,'ao','鳌山','peak'),
    (-2010,794,3450,76),
    (-1848,813,3430,82,'meadow','西跑马梁','mark'),
    (-1742,775,3382,40),
    (-1625,715,3368,36,'shrine','药王庙','mark'),
    (-1536,668,3424,20),
    (-1440,695,3330,23,'buckwheat','荞麦梁','mark'),
    (-1370,642,3226,48,'hollow','水窝子','camp'),
    (-1280,606,3380,32),
    (-1180,585,3482,13,'plane','飞机梁','peak'),
    (-1066,680,3389,10),
    (-988,764,3308,16),
    (-880,808,3363,18),
    (-831,904,3232,13),
    (-720,938,3160,29),
    (-622,998,3010,52),
    (-499,1042,2850,45,'saddle','低鞍营地','camp'),
    (-417,1050,3003,19),
    (-348,990,3092,12),
    (-282,958,3232,8,'pyramid','金字塔','peak'),
    (-215,1003,3120,13,'notch','金字塔垭口','mark'),
    (-117,1024,3260,16),
    (-20,1050,3200,21),
    (79,1110,3174,29,'west','西塬垭口','camp'),
    (185,1139,3295,23),
    (255,1070,3202,17),
    (357,1059,3308,14),
    (435,988,3219,19),
    (547,1031,3380,33,'scree','九重石海','mark'),
    (641,1072,3314,32),
    (709,1137,3292,44,'east','东塬','camp'),
    (817,1131,3392,57),
    (889,1046,3465,62,'array','万仙阵','mark'),
    (974,1011,3424,56),
    (1065,1005,3524,88,'taibai','太白梁','peak'),
    (1169,946,3510,92,'thunder','雷公庙遗址','mark'),
    (1246,891,3554,97),
    (1350,870,3588,130,'plateau','跑马梁','mark'),
    (1457,803,3562,118),
    (1551,783,3620,98),
    (1658,718,3598,75,'upper','二爷海垭口','mark'),
    (1745,655,3664,51),
    (1838,621,3766,37,'summit','拔仙台','peak'),
    (1859,565,3703,42),
    (1833,516,3637,52),
    (1805,515,3614,56),
    (1782,496,3600,66,'lake','大爷海','lake'),
    (1734,461,3613,75),
    (1692,409,3587,58,'highGate','文公岭','mark'),
    (1630,371,3510,50),
    (1590,290,3555,33,'divide','归途垭口','mark'),
    (1557,211,3411,27),
    (1575,139,3302,33),
    (1515,98,3175,34),
    (1489,21,3080,45,'shelter','山腰石屋','camp'),
    (1446,-62,3025,43),
    (1481,-131,2936,39),
    (1428,-228,2821,65,'forest','红杉林口','mark'),
    (1367,-244,2740,60),
    (1360,-338,2600,42),
    (1394,-402,2470,51),
    (1367,-516,2360,65,'rest','林间驿地','camp'),
    (1278,-585,2190,53),
    (1260,-675,2085,69),
    (1165,-739,1952,80,'brook','溪谷木桥','mark'),
    (1071,-770,1788,102),
    (1025,-871,1625,128),
    (947,-917,1517,131,'fields','山脚梯田','mark'),
    (863,-1006,1450,149),
    (784,-1056,1424,155),
    (724,-1041,1420,159,'exit','山脚值守站','exit'),
]

def smooth(a,b,x):
    t=np.clip((x-a)/(b-a),0.,1.)
    return t*t*(3-2*t)

def make_curve(controls):
    x,z,e,r=np.array([a[:4] for a in controls],float).T
    s=np.r_[0,np.cumsum(np.hypot(np.diff(x),np.diff(z)))]
    u=np.unique(np.r_[np.arange(0,s[-1],3.2),s])
    def arc(x):
        return CubicHermiteSpline(s,x, np.gradient(x,s)*.84)(u)
    q=np.stack([arc(x),arc(z)],axis=1)
    y=PchipInterpolator(s,e)(u)
    width=PchipInterpolator(s,r)(u)
    # Keep short, broken rock ribs along the skyline. Preserve named landmarks.
    relief=np.minimum(u-s[np.searchsorted(s,u,side='right')-1],s[np.searchsorted(s,u)]-u)
    y+=smooth(0,22,relief)*smooth(2400,3400,y)*(7*np.sin(u*.109)+3*np.sin(u*.246))
    return q,y,width,np.searchsorted(u,s)

P,Y,R,idx=make_curve(controls)
loc={a[4]:int(i) for a,i in zip(controls,idx) if len(a)>4}
Y=(Y-2000)/8
S=np.r_[0,np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]
X,Z=np.meshgrid(np.linspace(-W/2,W/2,2049),np.linspace(-D/2,D/2,1025))
base=np.fromfile(BASE/'qinling-v11.bin',dtype='<i2').reshape(X.shape)/80.
# Match a point to its nearest segment, then interpolate along the segment.
def project(P,x,z):
    pts=np.stack([x,z],axis=-1)
    _,i=cKDTree(P).query(pts,workers=2)
    def lookup(a):
        v=P[a+1]-P[a]
        b=pts-P[a]
        t=np.clip(np.sum(b*v,axis=1)/np.maximum(.0001,np.sum(v*v,axis=1)),0,1)
        return np.linalg.norm(b-t[:,None]*v,axis=1),a+t
    a,j=lookup(np.maximum(i-1,0))
    b,k=lookup(np.minimum(i,len(P)-2))
    return np.minimum(a,b),np.where(a<b,j,k)

def interp(row,j):
    return np.interp(j,np.arange(len(row)),row)

def sample(field,q):
    return map_coordinates(field,[(q[:,1]/D+.5)*1024,(q[:,0]/W+.5)*2048],order=1)

def terrain():
    data=base.copy()
    noise=base-gaussian_filter(base,4)
    # Work in strips; no full-resolution triangle mesh in the client.
    for row in range(0,len(X),80):
        sl=slice(row,row+80)
        x,z=X[sl].ravel(),Z[sl].ravel()
        dist,j=project(P,x,z)
        d=dist.reshape(X[sl].shape)
        i=j.reshape(d.shape)
        h=interp(Y,i)
        r=interp(R,i)
        t=interp(S,i)
        alpine=smooth(58,140,h)
        rough=.68+.12*np.sin(t*.04+d*.02)+.08*np.sin(t*.113-d*.012)
        slope=(.38+.62*alpine)*rough
        # A rounded crest becomes a blade at the narrows and a broad plateau at the summit meadows.
        fall=(np.hypot(r,d)-r)*slope
        design=h-fall+smooth(4,45,d)*noise[sl]*.75
        width=135+95*alpine
        mix=1-smooth(7,width,d)
        # Some spurs may retain high ground. Low ravines must meet the new ridge gradually.
        weight=np.maximum(mix, np.where(design>base[sl],1-smooth(20,width*1.43,d),0))
        data[sl]=base[sl]*(1-weight)+design*weight
    data=gaussian_filter(data,.76)
    # Shallow cut across the sides of two ridges, with separate, walkable alternate paths.
    branches=[]
    for start,end,offset,sink,kind in [('plane','saddle',171,12,'wind'),('divide','shelter',141,3,'slope')]:
        a,b=loc[start],loc[end]
        f=np.linspace(0,1,161)
        s=S[a]+f*(S[b]-S[a])
        q=np.stack([np.interp(s,S,c) for c in P.T],axis=1)
        v=(P[b]-P[a])/np.linalg.norm(P[b]-P[a])
        gap=np.sin(np.pi*f)
        # The sheltered route must actually be gentler. Parameterise height
        # by its own arc length, even as the displayed route distance follows s.
        if kind=='slope':
            q=P[a]+f[:,None]*(P[b]-P[a])
            gap*=1+.075*np.sin(f*np.pi*4)
        q+=np.array([v[1],-v[0]])*(offset*gap*(1+.09*np.sin(f*np.pi*5)))[:,None]
        dist=np.r_[0,np.cumsum(np.linalg.norm(np.diff(q,axis=0),axis=1))]
        u=dist/dist[-1]
        if kind=='slope':
            ys=Y[a]+u*(Y[b]-Y[a])
        else:
            ys=PchipInterpolator(np.linspace(0,1,7),np.interp(np.linspace(s[0],s[-1],7),S,Y))(u)
        ys-=sink*gap
        mask=(X>q[:,0].min()-55)&(X<q[:,0].max()+55)&(Z>q[:,1].min()-55)&(Z<q[:,1].max()+55)
        d,k=project(q,X[mask],Z[mask])
        h=interp(ys,k)
        ramp=1-smooth(4,39,d)
        ramp*=smooth(0,18,interp(gap,k)*offset)
        data[mask]+=(h-data[mask])*ramp
        branches.append(dict(id=kind,start=start,end=end,points=[[round(x,3),round(z,3),round(u,5)] for (x,z),u in zip(q,f)]))
    for a,i in zip(controls,idx):
        if len(a)<5:continue
        village=a[4] in ['village','exit']
        radius=75 if village else 22 if a[6]=='camp' else 11
        d=np.hypot(X-P[i,0],Z-P[i,1])
        mask=d<radius*1.65
        weight=1-smooth(radius*.55,radius*1.65,d[mask])
        flat=Y[i]+.014*(Z[mask]-P[i,1])+.01*(X[mask]-P[i,0])
        data[mask]+=(flat-data[mask])*weight
    # Lake lies in a sculpted cirque. Leave the north-west outlet low; smooth the
    # whole basin into the alpine shelf before adding a sub-grid water edge.
    cx,cz=1772,509
    d=np.hypot(X-cx,Z-cz)
    mask=d<105
    l=d[mask]
    theta=np.arctan2(Z[mask]-cz,X[mask]-cx)
    ramp=smooth(12,58,l)
    bowl=(3590-2000)/8 - .55 + 1.63*smooth(9,14,l)
    ribs=.5+.22*np.sin(theta*4+.74)+.17*np.sin(theta*7+l*.067)
    bowl+=ramp*(10+22*ribs)*smooth(-.27,.48,np.sin(theta))
    data[mask]+=(bowl-data[mask])*(1-smooth(24,89,l))
    # High broken amphitheatre on the far (southern) bank. Fade on both
    # approaches so the walking trail enters from the east and leaves north.
    back=smooth(13,37,Z[mask]-cz)*np.exp(-((l-51)/30)**2)
    ridge=np.sin(theta*8+.9)*.28+np.sin(theta*19+l*.1)*.18+noise[mask]*.04
    flank=(3590-2000)/8 + (15+8*ridge)*back
    data[mask]+=np.maximum(0,flank-data[mask])*smooth(0,.32,back)*smooth(15,33,Z[mask]-cz)
    # Blend a streambed into the foot of the valley. The narrow central span
    # uses a shared sub-grid surface for the wooden deck in height.js.
    k=loc['brook']
    forward=P[k+1]-P[k-1]
    forward/=np.linalg.norm(forward)
    rx,rz=X-P[k,0],Z-P[k,1]
    u=rx*forward[1]-rz*forward[0]
    v=rx*forward[0]+rz*forward[1]
    mask=(np.abs(u)<37)&(np.abs(v)<21)
    edge=smooth(2,9,np.abs(v[mask]))
    ground=Y[k]-1.8+edge*1.97
    ground-=.15*np.sign(v[mask])*np.maximum(0,np.abs(v[mask])-10)
    amount=(1-smooth(11,21,np.abs(v[mask])))*(1-smooth(19,37,np.abs(u[mask])))
    data[mask]+=(ground-data[mask])*amount
    return data,branches

def main():
    data,branches=terrain()
    assert np.all(np.abs(data*80)<32767)
    np.rint(data*80).astype('<i2').tofile(BASE/'pass-v14.bin')
    marks=[dict(id=a[4],name=a[5],kind=a[6],sample=int(i)) for a,i in zip(controls,idx) if len(a)>4]
    path=np.round(P,3).tolist()
    with (BASE/'traverse.js').open('w') as f:
        print('// Generated by scripts/v14/build-landscape.py. Fictional level coordinates only.',file=f)
        for name,content in [('LANDMARKS',marks),('LINE',path),('BRANCHES',branches)]:
            print('export const '+name+' = [',file=f)
            for item in content:
                print('  '+json.dumps(item,ensure_ascii=False,separators=(',',':'))+',',file=f)
            print('];',file=f)
    print('      km   ground   landmark')
    alt=2000+8*sample(data,P)
    for m in marks:
        i=m['sample']
        print('%8.2f  %6.0f   %s'%(.008*S[i],alt[i],m['name']))
    print('distance',round(.008*S[-1],2),'gain',round(sum(np.maximum(0,np.diff(alt)))),'descent',round(sum(np.maximum(0,-np.diff(alt)))))
    for b in branches:
        l=np.sum(np.linalg.norm(np.diff(np.array(b['points'])[:,:2],axis=0),axis=1))
        print('branch',b['id'],round(l),round(S[loc[b['end']]]-S[loc[b['start']]]))
if __name__=='__main__':
    main()
