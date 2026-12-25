"""Bake the imaginary v1.4 traverse. Run at repository root with NumPy and SciPy.

The v1.1 backdrop stays intact for classic saves. Design controls use rounded game-space fits to the supplied
OSM / SRTM profile through the lake, then a fictional northern descent. Neither these controls nor the baked result is a GPS track.
"""
from pathlib import Path
import json
import numpy as np
from scipy.interpolate import PchipInterpolator, CubicHermiteSpline
from scipy.ndimage import gaussian_filter, gaussian_filter1d, map_coordinates
from scipy.spatial import cKDTree

BASE = Path('public/shared')
W = .7 * 111320 * np.cos(np.deg2rad(34)) / 8
D = .24 * 110540 / 8
# x, z, design elevation (game m), crest roundness (scene units), optional id, name, kind[, alias]
# Controls are anchored to OSM/SRTM real landmark spacing and North Slope topography,
# smoothed into a fictionalized playable traverse (not a real-world GPS navigation track).
controls = [
    # Tangkou to lake: rounded design controls fitted to distance, bends and profile.
    # OSM 10548040 / SRTM, 417 samples. Fit bends at ~215 m spacing,
    # constraining the arc length between named sites. Heights are smoothed
    # design values. The lakeshore approach ends on dry ground.
    (-2451.0, -261.0, 1930, 145, 'village', '塘口村', 'start'),
    (-2453.7, -237.2, 1996, 140),
    (-2446.1, -211.6, 2057, 134),
    (-2437.9, -185.9, 2098, 129),
    (-2443.6, -159.6, 2164, 124),
    (-2456.3, -134.7, 2225, 119),
    (-2449.2, -108.1, 2307, 114),
    (-2448.2, -80.3, 2397, 108),
    (-2429.2, -60.4, 2490, 103),
    (-2409.1, -43.8, 2562, 98),
    (-2394.8, -19.6, 2618, 92),
    (-2366.5, -13.6, 2674, 87),
    (-2345.2, 3.7, 2723, 82, 'shed', '药棚营地', 'camp'),
    (-2322.3, 16.2, 2791, 69),
    (-2294.9, 21.7, 2821, 56),
    (-2281.8, 46.7, 2824, 44),
    (-2261.6, 68.3, 2815, 31),
    (-2265.2, 93.0, 2834, 18, 'fire', '火烧坡', 'scenic'),
    (-2272.0, 123.5, 2877, 26),
    (-2273.8, 149.9, 2912, 33),
    (-2273.7, 176.8, 2935, 41),
    (-2283.6, 200.6, 2947, 49),
    (-2293.0, 224.6, 2964, 56),
    (-2291.2, 254.1, 2992, 64, 'camp2900', '2900营地', 'camp'),
    (-2293.0, 275.6, 3032, 60),
    (-2271.7, 292.1, 3061, 57),
    (-2274.4, 318.6, 3084, 53),
    (-2291.5, 338.3, 3109, 50),
    (-2307.1, 358.2, 3153, 46),
    (-2318.2, 380.6, 3204, 43),
    (-2343.4, 390.0, 3258, 39),
    (-2357.6, 411.7, 3287, 36),
    (-2369.0, 434.2, 3308, 32, 'bonsai', '盆景园', 'mark'),
    (-2380.0, 455.8, 3317, 33),
    (-2394.2, 475.3, 3326, 35),
    (-2405.3, 496.7, 3332, 36, 'baiqi', '白起庙', 'mark'),
    (-2399.0, 522.8, 3344, 38),
    (-2377.0, 538.8, 3331, 40),
    (-2353.7, 551.7, 3316, 41),
    (-2328.9, 561.1, 3302, 43),
    (-2301.7, 563.7, 3303, 45),
    (-2281.2, 580.8, 3331, 47),
    (-2258.4, 594.6, 3358, 48),
    (-2240.7, 615.2, 3370, 50),
    (-2216.4, 621.5, 3369, 52),
    (-2197.8, 639.7, 3360, 54),
    (-2171.3, 644.2, 3353, 56),
    (-2149.8, 660.5, 3349, 57),
    (-2132.4, 680.1, 3357, 59),
    (-2125.6, 706.2, 3379, 61),
    (-2103.8, 722.9, 3407, 63),
    (-2093.3, 747.8, 3448, 64),
    (-2086.3, 773.3, 3460, 66),
    (-2085.0, 798.4, 3477, 68, 'beacon', '老导航架', 'mark'),
    (-2065.6, 818.9, 3483, 75),
    (-2040.5, 830.6, 3482, 83),
    (-2016.1, 843.1, 3470, 90, 'ao', '鳌山·新导航架', 'peak'),
    (-1988.1, 847.6, 3451, 88),
    (-1960.1, 849.9, 3438, 86),
    (-1932.5, 853.5, 3431, 85),
    (-1905.2, 844.0, 3417, 83),
    (-1877.5, 853.0, 3408, 81),
    (-1849.9, 847.7, 3385, 80),
    (-1823.2, 842.2, 3373, 78),
    (-1797.9, 833.5, 3357, 76, 'meadow', '西跑马梁', 'mark'),
    (-1773.5, 819.3, 3356, 70),
    (-1747.9, 809.1, 3359, 63),
    (-1721.5, 799.6, 3367, 57),
    (-1704.0, 777.1, 3373, 51),
    (-1678.6, 765.1, 3362, 44),
    (-1655.4, 752.1, 3361, 38, 'shrine', '药王庙', 'mark'),
    (-1628.8, 745.4, 3364, 36),
    (-1604.2, 732.0, 3380, 33),
    (-1592.3, 707.2, 3396, 30),
    (-1573.1, 687.5, 3396, 28),
    (-1545.3, 680.5, 3389, 26),
    (-1521.3, 666.4, 3385, 23),
    (-1500.3, 648.6, 3373, 20),
    (-1476.1, 635.9, 3382, 18, 'wheat', '麦秸岭', 'scenic'),
    (-1448.4, 633.3, 3343, 19),
    (-1422.1, 623.6, 3344, 20),
    (-1394.9, 628.9, 3367, 20),
    (-1367.5, 631.1, 3418, 21),
    (-1344.3, 643.3, 3491, 22, 'buckwheat', '荞麦梁', 'mark'),
    (-1319.7, 648.3, 3469, 27),
    (-1296.5, 642.9, 3429, 32),
    (-1271.5, 644.6, 3378, 38),
    (-1249.7, 632.1, 3330, 43),
    (-1227.4, 636.6, 3286, 48, 'hollow', '水窝子', 'camp'),
    (-1205.5, 648.6, 3300, 42),
    (-1181.3, 656.7, 3343, 37),
    (-1155.3, 661.1, 3383, 32),
    (-1144.8, 684.7, 3438, 26),
    (-1119.7, 689.1, 3463, 20),
    (-1095.0, 689.8, 3469, 15, 'plane', '飞机梁', 'peak'),
    (-1074.3, 702.3, 3448, 15),
    (-1071.1, 729.6, 3422, 16),
    (-1049.1, 746.5, 3388, 16),
    (-1054.4, 774.4, 3376, 16),
    (-1039.3, 794.0, 3304, 17),
    (-1023.3, 811.5, 3224, 17),
    (-1014.1, 834.6, 3168, 17),
    (-988.1, 838.1, 3139, 18),
    (-971.0, 857.1, 3123, 18, 'rib1', '梁一垭口', 'scenic'),
    (-947.8, 871.3, 3144, 18),
    (-939.6, 898.4, 3182, 18),
    (-914.6, 904.8, 3193, 18),
    (-894.0, 915.3, 3194, 18),
    (-869.1, 900.0, 3217, 18),
    (-841.9, 908.9, 3219, 18),
    (-826.3, 929.8, 3212, 18),
    (-808.2, 948.3, 3223, 18),
    (-789.7, 967.6, 3243, 18),
    (-765.4, 969.3, 3293, 18, 'rib2', '梁二', 'scenic'),
    (-740.1, 965.8, 3274, 18),
    (-714.5, 967.0, 3235, 18),
    (-694.9, 984.6, 3207, 18),
    (-668.5, 992.6, 3201, 18),
    (-663.4, 1018.6, 3221, 18),
    (-644.4, 1032.3, 3233, 18),
    (-621.8, 1041.8, 3275, 18),
    (-602.2, 1056.3, 3314, 18, 'rib3', '梁三', 'scenic'),
    (-574.2, 1061.3, 3282, 20),
    (-561.7, 1035.3, 3246, 23),
    (-534.6, 1028.9, 3221, 26),
    (-519.0, 1007.4, 3171, 28),
    (-495.6, 996.3, 3129, 30),
    (-472.8, 985.0, 3102, 33),
    (-452.7, 968.0, 3106, 36),
    (-439.3, 944.6, 3119, 38),
    (-414.4, 948.4, 3088, 40),
    (-391.1, 945.5, 3033, 43),
    (-366.2, 947.8, 2972, 46),
    (-345.7, 957.7, 2920, 48, 'saddle', '2800营地', 'camp'),
    (-321.4, 946.1, 2930, 44),
    (-294.2, 934.9, 2966, 39),
    (-275.7, 958.3, 2990, 35),
    (-249.2, 964.2, 3016, 31),
    (-223.2, 971.2, 3013, 27),
    (-197.8, 979.6, 3011, 22),
    (-174.1, 986.2, 3030, 18, 'south', '南天门垭口', 'scenic'),
    (-159.4, 1007.0, 3087, 17),
    (-146.3, 1025.0, 3146, 16),
    (-121.4, 1029.8, 3212, 15),
    (-95.9, 1028.1, 3263, 14),
    (-88.0, 1055.4, 3312, 12),
    (-68.7, 1072.0, 3350, 11),
    (-54.3, 1092.4, 3395, 10),
    (-32.4, 1101.2, 3406, 9, 'pyramid', '金字塔', 'peak'),
    (-10.8, 1114.9, 3387, 10),
    (13.5, 1117.1, 3373, 11),
    (34.7, 1127.9, 3379, 12),
    (60.7, 1125.8, 3372, 13),
    (85.9, 1128.8, 3387, 14),
    (111.9, 1135.1, 3396, 15),
    (114.1, 1162.0, 3405, 16, 'notch', '金字塔垭口', 'mark', '塔一'),
    (129.1, 1185.8, 3427, 16),
    (157.3, 1184.8, 3389, 17),
    (183.2, 1179.9, 3330, 17),
    (209.5, 1176.1, 3314, 17),
    (235.7, 1183.7, 3328, 17),
    (262.8, 1181.6, 3374, 18),
    (284.6, 1194.2, 3398, 18, 'tower2', '塔二', 'scenic'),
    (313.2, 1186.6, 3365, 18),
    (341.0, 1183.5, 3353, 18),
    (353.5, 1154.9, 3324, 18),
    (380.2, 1143.3, 3280, 18, 'spring3', '塔三水源', 'scenic'),
    (402.3, 1126.8, 3287, 19),
    (422.3, 1108.6, 3297, 20),
    (446.4, 1097.6, 3317, 22),
    (473.1, 1091.2, 3336, 23),
    (499.6, 1101.2, 3330, 24),
    (521.7, 1084.9, 3310, 25),
    (548.3, 1078.1, 3267, 26),
    (573.0, 1090.3, 3209, 27),
    (596.5, 1103.1, 3166, 28),
    (622.4, 1110.6, 3151, 30),
    (650.0, 1108.1, 3147, 31),
    (672.9, 1115.6, 3138, 32, 'west', '西塬垭口', 'camp'),
    (699.7, 1120.6, 3191, 32),
    (724.3, 1121.5, 3260, 33),
    (749.2, 1128.1, 3348, 33),
    (774.0, 1120.2, 3434, 34),
    (794.3, 1135.8, 3508, 34, 'scree', '九重石海', 'mark'),
    (816.5, 1149.4, 3496, 35),
    (844.2, 1145.5, 3475, 36),
    (871.1, 1139.5, 3450, 37),
    (880.9, 1112.7, 3418, 38),
    (899.3, 1093.5, 3402, 39),
    (915.2, 1072.3, 3390, 40),
    (932.4, 1051.8, 3351, 42),
    (947.5, 1030.4, 3305, 43),
    (962.4, 1007.5, 3282, 44),
    (962.0, 978.4, 3263, 45),
    (984.6, 961.8, 3240, 46),
    (1011.0, 959.8, 3191, 47),
    (1033.3, 949.0, 3167, 48, 'east', '东塬', 'camp', '大石河营地'),
    (1059.4, 934.4, 3174, 50),
    (1085.6, 948.7, 3198, 52),
    (1114.5, 945.2, 3249, 53),
    (1139.7, 958.5, 3319, 55),
    (1165.5, 958.7, 3383, 57),
    (1192.7, 958.8, 3440, 59),
    (1218.3, 971.3, 3489, 60),
    (1246.5, 973.1, 3530, 62),
    (1272.4, 979.5, 3564, 64, 'array', '万仙阵', 'mark'),
    (1292.4, 962.8, 3552, 68),
    (1316.8, 966.1, 3550, 71),
    (1340.0, 963.2, 3546, 74),
    (1358.4, 954.2, 3533, 78, 'thunder', '雷公庙遗址', 'mark'),
    (1380.8, 940.5, 3514, 79),
    (1403.7, 924.2, 3509, 80),
    (1414.0, 897.0, 3506, 82),
    (1439.6, 885.5, 3508, 83),
    (1454.9, 863.3, 3512, 84),
    (1475.2, 844.2, 3504, 86),
    (1500.3, 834.6, 3489, 87),
    (1518.4, 816.2, 3487, 88, 'taibai', '太白梁', 'peak'),
    (1547.9, 808.6, 3507, 93),
    (1563.6, 783.4, 3533, 99),
    (1591.5, 776.2, 3567, 104),
    (1615.8, 765.2, 3602, 110),
    (1642.9, 761.9, 3643, 115),
    (1669.8, 755.8, 3668, 121),
    (1693.9, 742.9, 3674, 126, 'plateau', '东跑马梁', 'mark'),
    (1716.8, 725.9, 3666, 116),
    (1737.6, 705.0, 3654, 106),
    (1766.2, 706.9, 3652, 96),
    (1790.3, 695.6, 3670, 86, 'upper', '大爷海西梁', 'mark'),
    (1818.0, 685.3, 3669, 82),
    (1825.4, 656.0, 3655, 77),
    (1843.9, 633.3, 3659, 73),
    (1834.6, 602.3, 3633, 68),
    (1853.0, 588.0, 3600, 64, 'lake', '大爷海', 'lake'),
    (1866, 615, 3662, 28),
    (1888, 609, 3720, 20),
    (1907, 620, 3767, 21, 'summit', '拔仙台', 'peak'),
    (1953, 580, 3684, 44),
    (1968, 504, 3622, 52),
    (1986, 424, 3568, 54),
    (1998, 348, 3538, 54, 'highGate', '大文公庙', 'mark'),
    (1945, 288, 3474, 46),
    (1886, 232, 3408, 42, 'divide', '归途垭口', 'mark'),
    (1805, 192, 3312, 32),
    (1742, 144, 3210, 34),
    (1665, 94, 3100, 56, 'shelter', '放羊寺', 'camp'),
    (1588, 20, 2992, 36),
    (1524, -88, 2880, 28, 'mingxing', '明星寺', 'mark', '明心寺'),
    (1468, -182, 2826, 30),
    (1414, -274, 2790, 32, 'forest', '平安寺', 'mark'),
    (1346, -364, 2655, 34),
    (1284, -454, 2500, 38),
    (1234, -546, 2360, 55, 'rest', '林间驿地', 'camp'),
    (1182, -642, 2188, 48),
    (1148, -706, 2068, 56),
    (1108, -768, 1952, 72, 'brook', '溪谷木桥', 'mark'),
    (1038, -838, 1768, 92),
    (982, -898, 1625, 115),
    (932, -948, 1517, 125, 'fields', '山脚梯田', 'mark'),
    (858, -1008, 1452, 145),
    (800, -1044, 1424, 152),
    (752, -1042, 1420, 158, 'exit', '山脚值守站', 'exit'),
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

def sculpt_flanks(data, branches, noise):
    # Translate the DEM vertically by the local tread bias. Interpolate that
    # bias in map space so bends and parallel paths share one hillside.
    # Both branches and the north descent depart from the survey corridor.
    lines = [P] + [np.array(b['points'])[:, :2] for b in branches]
    points = np.concatenate(lines)
    cols = np.rint((points[:, 0]/W + .5)*2048).astype(int)
    rows = np.rint((points[:, 1]/D + .5)*1024).astype(int)
    bias = sample(data, points) - sample(base, points)
    sums = np.zeros_like(data)
    count = np.zeros_like(data)
    np.add.at(sums, (rows, cols), bias)
    np.add.at(count, (rows, cols), 1)
    sigma = (38*1024/D, 38*2048/W)
    shift = gaussian_filter(sums, sigma) / (gaussian_filter(count, sigma) + .00012)

    mask = (X > -2900) & (X < 2400) & (Z > -1400) & (Z < 1550)
    x, z = X[mask], Z[mask]
    d, j = project(P, x, z)
    wind, k = project(lines[1], x, z)
    slope, _ = project(lines[2], x, z)
    gap = np.minimum(np.minimum(wind, slope), d)
    t = interp(S, j)

    def reach(start, end, fade=65):
        return smooth(S[loc[start]]-fade, S[loc[start]], t) * (1-smooth(S[loc[end]], S[loc[end]]+fade, t))

    # The forest approach cuts across a slope. The two navigation frames,
    # east meadow and running ridges sit on gentler, wider shoulders.
    meadow = reach('bonsai', 'shrine') + reach('east', 'upper')
    talus = reach('west', 'scree', 120)
    north = reach('summit', 'exit')
    inner = smooth(3.6, 12 + 7*meadow + 8*talus + 9*north, gap)
    target = base[mask] + shift[mask]
    amount = inner * (.94 - .10*meadow - .14*talus - .19*north)
    # Retain the downhill stream channel, the temple ledges and lake bowl.
    for name, radius in [('village', 43), ('exit', 48), ('brook', 36), ('fields', 31),
                         ('shelter', 21), ('mingxing', 22), ('forest', 14), ('lake', 44), ('summit', 45)]:
        cx, cz = P[loc[name]]
        amount *= smooth(radius, radius+30, np.hypot(x-cx, z-cz))
    amount *= smooth(42, 80, np.hypot(x-1847, z-559))

    # 04, 05, 06a: a narrow broken crest with scree on the flanks. Replace
    # the inner shoulder once, without stacking cuts down to the valley.
    blade = np.maximum(reach('wheat', 'buckwheat', 90), reach('rib1', 'rib3', 140))
    angle = .14*x + .057*z + .84*np.sin(.08*z)
    grade = .80 + .10*np.sin(angle) + .08*np.sin(.31*x+.14*z)
    crest = interp(gaussian_filter1d(Y, 2.35), j) - grade*np.maximum(d-1.4, 0)
    shoulder = blade * (1-smooth(10, 32, d)) * smooth(1.8, 4, gap)
    ground = data[mask] + (target-data[mask])*amount
    ground += (crest-ground)*shoulder

    # 白石支路 crosses the flank above a deep gully. Blend its near crown
    # into the same slope while leaving the fork and return junction open.
    u = k / (len(lines[1])-1)
    exposed = smooth(.05, .22, u) * (1-smooth(.78, .94, u)) * smooth(0, 17, d-wind)
    crown = interp(sample(data, lines[1]), k) - .73*np.maximum(wind-2, 0)
    ground += (crown-ground)*exposed*smooth(2, 5, wind)*(1-smooth(11, 33, wind))

    rough = noise[mask]
    ribs = np.sin(.093*x + .042*z + 1.3*np.sin(.047*z)) + .45*np.sin(.23*x - .11*z)

    delta = np.zeros_like(x)

    # Offset summits: x/z, elevation above the adjacent pass (scene units),
    # orientation, longitudinal and transverse grades. Join faces by their
    # upper envelope so overlapping buttresses never add up to a round dome.
    def spur(anchor, dx, dz, rise, yaw, along, across):
        i = loc[anchor]
        cx, cz = P[i] + [dx, dz]
        r = np.hypot(x-cx, z-cz)
        near = r < 138
        u = (x[near]-cx)*np.cos(yaw) + (z[near]-cz)*np.sin(yaw)
        v = (z[near]-cz)*np.cos(yaw) - (x[near]-cx)*np.sin(yaw)
        face = along*np.abs(u) + across*np.abs(v + 2.1*np.sin(.14*u))
        height = Y[i] + rise - face + 1.35*ribs[near] + .55*rough[near]
        weight = 1-smooth(66, 138, r[near])
        delta[near] += weight*np.maximum(0, height-ground[near]-delta[near])

    spur('south', 7, 38, 31, .78, .58, 1.18)
    spur('pyramid', -11, 14, 20, .92, .62, 1.10)
    spur('notch', 20, -26, 23, .58, .48, 1.08)
    spur('tower2', 13, 25, 21, -.21, .55, 1.02)
    spur('scree', 22, -21, 13, .42, .34, .55)
    # 09a/47: the high east wall turns behind the stone hut. The low lip
    # between the two west spurs stays open to the distant mountains.
    spur('lake', 40, -49, 22, 1.22, .31, .77)
    spur('lake', 14, -83, 23, .46, .29, .66)
    spur('lake', -25, -73, 14, .29, .33, .58)
    spur('lake', -61, -21, 16, -.64, .34, .72)
    spur('divide', 12, -62, 29, .76, .41, .81)
    spur('shelter', 16, -57, 26, .28, .31, .56)
    spur('forest', -54, 12, 27, .88, .32, .75)
    spur('forest', 33, -54, 24, .79, .41, .59)
    spur('brook', -65, -9, 30, .43, .38, .62)
    spur('exit', -92, 18, 38, 1.35, .23, .48)

    protect = smooth(8, 22, gap)
    protect *= smooth(32, 45, np.hypot(x-1847, z-559))
    protect *= smooth(28, 53, np.hypot(x-1907, z-630.8))
    for name, radius in [('village', 52), ('exit', 48), ('brook', 36), ('fields', 31), ('shelter', 19)]:
        cx, cz = P[loc[name]]
        protect *= smooth(radius, radius+22, np.hypot(x-cx, z-cz))
    data[mask] = ground + delta * protect

def sculpt_third_ridge(data, wind_line):
    # 06a: a narrow broken crest above long scree fans. Use the GLO-30
    # shoulders here instead of stacking both flank cuts around the bend.
    start, end = P[loc['rib2']], P[loc['rib3']]
    dx, dz = end - start
    length = np.hypot(dx, dz)
    mask = (X > start[0]-230) & (X < end[0]+230) & (Z > start[1]-230) & (Z < end[1]+230)
    x, z = X[mask], Z[mask]
    along = ((x-start[0])*dx + (z-start[1])*dz) / length
    across = ((z-start[1])*dx - (x-start[0])*dz) / length
    d, j = project(P, x, z)
    wind_gap, _ = project(wind_line, x, z)
    weight = smooth(-70, 0, along) * (1-smooth(length+24, length+94, along))
    weight *= (1-smooth(86, 170, np.abs(across))) * smooth(10, 65, wind_gap)

    # Keep the walking line, then break away immediately on its two sides.
    # Beyond the spine the DEM carries the off-centre crest and drainage.
    height = interp(gaussian_filter1d(Y, 2.35), j)
    run = np.maximum(0, d-1.0)
    grade = .88 + .11*np.sin(.16*along) + .08*np.cos(.35*along)
    crest = height - run*grade
    seam = .24*along - .10*across + .8*np.sin(.076*along + .04*across)
    gullies = np.maximum(0, np.cos(seam))**4 + .42*np.sin(2.3*seam)
    slope = base[mask] - (1.6 + 3.1*gullies)*smooth(3, 22, d)
    # Where the trail cuts inside a bend, avoid raising a second lip as
    # the eroded face rejoins the offset high point of the coarse DEM.
    shoulder = height - 12*np.tanh(run*grade/12) - 1.4*gullies
    slope -= np.maximum(0, slope-shoulder)*(1-smooth(24, 61, d))
    target = crest + (slope-crest)*smooth(5, 26, d)

    # The track skirts the divide. Trace the high ground on transverse
    # GLO-30 profiles, smoothing the offsets rather than the rock edge.
    segment = slice(loc['rib2'], loc['rib3']+1)
    line = P[segment]
    tangent = np.gradient(line, S[segment], axis=0)
    normal = np.column_stack((-tangent[:, 1], tangent[:, 0]))
    normal /= np.linalg.norm(normal, axis=1, keepdims=True)
    offsets = np.arange(-14, 15)
    sections = line[:, None, :] + offsets[None, :, None]*normal[:, None, :]
    levels = sample(base, sections.reshape(-1, 2)).reshape(sections.shape[:2])
    shift = gaussian_filter1d(offsets[levels.argmax(axis=1)].astype(float), 1.4)
    divide = line + normal*shift[:, None]
    gap, k = project(divide, x, z)
    top = np.maximum(sample(base, divide), Y[segment])
    spine = interp(top, k) + 1.25 + .56*np.sin(along*.39) - gap*.89
    # At the two summit markers the route meets the crest again.
    inset = np.minimum(interp(S[segment], k)-S[loc['rib2']], S[loc['rib3']]-interp(S[segment], k))
    target += np.maximum(0, spine-target)*(1-smooth(10, 23, gap))*smooth(10, 32, inset)
    data[mask] += (target-data[mask])*weight*smooth(1.7, 4.0, d)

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
    # Localized landform sculpting for three v1.4 traverse segments only:
    # 1) 飞机梁 broad rounded whaleback -> 梁一/梁二 narrow asymmetric blade ridge
    # 2) 金字塔 asymmetric shark-fin oblique scree slope + short craggy shoulder + flared wide base + flank bastion
    # 3) 九重石海 saddle-to-broad-dome scree massif (preserving the approach saddle)
    # All blends vanish strictly outside these three zones, leaving lake/other landmarks/route untouched.
    def signed_project(x,z):
        pts=np.stack([x,z],axis=-1)
        _,i=cKDTree(P).query(pts,workers=2)
        def lookup(a):
            v=P[a+1]-P[a]
            b=pts-P[a]
            t=np.clip(np.sum(b*v,axis=1)/np.maximum(.0001,np.sum(v*v,axis=1)),0,1)
            perp=b-t[:,None]*v
            # Forward = (v_x, v_z), right-hand normal = (-v_z, v_x) (south/+z when heading east)
            sg=np.where(perp[:,0]*(-v[:,1])+perp[:,1]*v[:,0]>=0,1.,-1.)
            return np.linalg.norm(perp,axis=1),a+t,sg
        a,j,sa=lookup(np.maximum(i-1,0))
        b,k,sb=lookup(np.minimum(i,len(P)-2))
        c=a<b
        return np.where(c,a,b),np.where(c,j,k),np.where(c,sa,sb)

    s_plane=S[loc['plane']]
    s_pyr=S[loc['pyramid']]
    s_scree=S[loc['scree']]
    # Restrict processing to the dynamic bounding box covering all three zones + smooth margin
    p_seg=P[loc['plane']:loc['scree']+1]
    zone_mask=(X>p_seg[:,0].min()-320)&(X<p_seg[:,0].max()+320)&(Z>p_seg[:,1].min()-320)&(Z<p_seg[:,1].max()+320)
    zx,zz=X[zone_mask],Z[zone_mask]
    zd,zj,zsg=signed_project(zx,zz)
    zt=interp(S,zj)
    zh=interp(Y,zj)
    zsd=zd*zsg
    zcur=data[zone_mask]
    znoise=noise[zone_mask]
    zout=zcur.copy()

    # Smooth side selector: 0 = left/north (-sd), 1 = right/south (+sd); C1 smooth at centerline
    sr=smooth(-7.,7.,zsd)

    # --- 1) 飞机梁主体宽厚圆肩 -> 梁一/梁二骤窄不对称单刃脊 ---
    w1=smooth(s_plane-230.,s_plane-125.,zt)*(1-smooth(s_plane+525.,s_plane+635.,zt))
    # 0 on broad 飞机梁 dome, 1 along narrow asymmetric 梁一/梁二 ridge
    # Left transitions slightly earlier to avoid bulging into the wind-branch valley bend
    to_blade_L=smooth(s_plane+45.,s_plane+168.,zt)
    to_blade_R=smooth(s_plane+70.,s_plane+210.,zt)
    to_blade=to_blade_L*(1-sr)+to_blade_R*sr
    # 飞机梁主体: broad rounded whaleback dome (slight natural L/R asymmetry)
    r_dome_L=50.+5.*np.sin(zt*.032)
    r_dome_R=60.+5.*np.cos(zt*.028)
    s_dome_L=.41
    s_dome_R=.36
    # 梁一/梁二: left steep jagged bedrock cliff, right long uniform smooth scree chute
    r_blade_L=6.2+1.0*np.sin(zt*.065)
    r_blade_R=16.5+1.8*np.cos(zt*.052)
    s_blade_L=.76
    s_blade_R=.36
    r1_L=r_dome_L*(1-to_blade_L)+r_blade_L*to_blade_L
    r1_R=r_dome_R*(1-to_blade_R)+r_blade_R*to_blade_R
    s1_L=s_dome_L*(1-to_blade_L)+s_blade_L*to_blade_L
    s1_R=s_dome_R*(1-to_blade_R)+s_blade_R*to_blade_R
    r1=r1_L*(1-sr)+r1_R*sr
    s1=s1_L*(1-sr)+s1_R*sr
    # Subtle crag ribs along 梁一/梁二 left cliff and weathered swells on 飞机梁 dome
    crag1=(1-sr)*to_blade_L*smooth(6.,18.,zd)*(1-smooth(48.,86.,zd))*(1.4*np.sin(zt*.19+zd*.08)+.95*np.sin(zt*.37-zd*.14))
    swell1=(1-to_blade)*smooth(10.,34.,zd)*(1.1*np.sin(zt*.055+zsd*.045)+.65*np.cos(zt*.11-zsd*.06))
    fall1=(np.hypot(r1,zd)-r1)*s1
    design1=zh-fall1+crag1+swell1+smooth(5.,42.,zd)*znoise*(.55+.35*to_blade_L*(1-sr)-.32*to_blade_R*sr)
    # Soft-cap downward cut on the left blade side so it never gouges a crater against the wind branch bend
    cut1=np.maximum(0.,zcur-design1)
    safe_design1=np.where(design1<zcur,zcur-5.0*np.tanh(cut1/5.0),design1)
    # Smoothly fade left blade cliff into the existing valley; right sweeping scree extends wide
    env_max1=(195.*(1-to_blade_L)+95.*to_blade_L)*(1-sr)+(235.*(1-to_blade_R)+215.*to_blade_R)*sr
    env1=w1*(1-smooth(np.minimum(18.,env_max1*.22),env_max1,zd))*smooth(2.,10.,zd)
    # Use soft-capped safe_design1 only on left blade side; keep full rounded uplift everywhere else
    target1=safe_design1*(1-sr)*to_blade_L+design1*(1-(1-sr)*to_blade_L)
    zout=zout*(1-env1)+target1*env1

    # --- 2) 金字塔: 长直碎石大斜坡 + 短肩岩脊 + 宽基座 + 侧旁邻峰遮挡 ---
    w2=smooth(s_pyr-205.,s_pyr-115.,zt)*(1-smooth(s_pyr+95.,s_pyr+175.,zt))
    # Peak sharpness peaks right at s_pyr, keeping saddle/notch organic
    apex2=np.exp(-((zt-s_pyr)/110.)**2)
    r2_L=9.0-2.5*apex2
    r2_R=6.0-1.5*apex2
    # Right side (+sd): long straight uniform dark-gray scree chute flaring into a massive wide base
    d_flare_R=zd-.35*np.maximum(0.,zd-22.)*smooth(22.,110.,zd)
    fall2_R=(np.hypot(r2_R,d_flare_R)-r2_R)*.34
    # Left side (-sd): shorter steeper craggy shoulder with subtle fractured rock rib (not a wide shelf)
    shelf2_L=.85*np.exp(-((zd-26.)/9.)**2)*apex2
    crag2_L=smooth(7.,19.,zd)*(1-smooth(52.,92.,zd))*(1.45*np.sin(zt*.17+zd*.12)+.95*np.cos(zt*.31-zd*.17))
    fall2_L=(np.hypot(r2_L,zd)-r2_L)*.94-shelf2_L-crag2_L
    design2=zh-(fall2_L*(1-sr)+fall2_R*sr)+smooth(6.,44.,zd)*znoise*(.78*(1-sr)+.18*sr)
    # Right chute & wide base reach far out; left shoulder cuts sharply shorter
    env_max2=102.*(1-sr)+240.*sr
    env2=w2*(1-smooth(16.,env_max2,zd))*smooth(1.8,7.5,zd)
    zout=zout*(1-env2)+design2*env2
    # Secondary craggy neighbor peak bastion (塔一 feel) off the left/NW flank, clear of trail
    px0,pz0=P[loc['pyramid']]
    bx,bz=px0-50.,pz0-52.
    bd=np.hypot(zx-bx,zz-bz)
    bmask=bd<68.
    if np.any(bmask):
        # Asymmetric rocky tooth reaching ~3326m (lower than 金字塔 3406m, well clear of trail)
        b_top=(3326.-2000.)/8.
        b_h=b_top-(np.hypot(7.5,bd[bmask])-7.5)*.82+znoise[bmask]*.95
        b_w=(1-smooth(10.,64.,bd[bmask]))*smooth(9.,24.,zd[bmask])
        b_blend=np.maximum(0.,b_h-zout[bmask])*b_w
        zout[bmask]+=b_blend

    # --- 3) 九重石海: 保留先落鞍部再上宽厚穹坡 ---
    # Saddle around s_scree-120 (~4778) stays untouched; dome widens sharply only after s_scree-80
    w3=smooth(s_scree-84.,s_scree-20.,zt)*(1-smooth(s_scree+115.,s_scree+195.,zt))
    r3_L=44.+4.*np.sin(zt*.036)
    r3_R=54.+5.*np.cos(zt*.031)
    r3=r3_L*(1-sr)+r3_R*sr
    s3=.44*(1-sr)+.35*sr
    # Broad organic scree-lobe swells running downslope (NOT horizontal regular steps)
    lobe3=smooth(10.,34.,zd)*(1.35*np.sin(zsd*.065+zt*.031)+.9*np.cos(zsd*.11-zt*.057)+.55*np.sin(zt*.14+zd*.05))
    fall3=(np.hypot(r3,zd)-r3)*s3
    design3=zh-fall3+lobe3+smooth(6.,46.,zd)*znoise*.78
    env3=w3*(1-smooth(20.,235.,zd))*smooth(2.5,10.,zd)
    # Build up thick rounded shoulders without digging unnatural troughs near the saddle
    zout=zout*(1-env3)+np.maximum(zout,design3)*env3

    data[zone_mask]=zout

    # Localized landform sculpting for the North Slope West Route (post-summit ONLY):
    # Strictly gated to t >= S[loc['summit']] + 45 and away from 大爷海 cirque so pre-summit zones & lake stay untouched.
    # Fixes:
    # A) 大文公庙 -> 归途垭口: true alpine saddle flanked by an east rocky massif + broad west shoulder
    #    supporting the slope detour, opening into a deep larch V-valley.
    # B) 放羊寺 (~3100m): gentle meadow terrace shelf backed by a wooded/rocky hillside on the west (-sd).
    # C) 明星寺 (~2880m): steep granite cliff buttress rising immediately uphill (-sd) + pine valley drop (+sd).
    # D) 平安寺 (~2790m): prominent cloud-viewing ridge crest dropping into deep valleys on both flanks,
    #    with distant jagged lower spurs across the eastern misty chasm & interlocking ridges/gullies below.
    # E) 林间驿地 -> 溪谷木桥 -> 山脚梯田 -> 值守站: converging V-shaped stream canyon opening into a
    #    valley floor cradled by verdant foothills.
    cx,cz=1848.,565.
    s_summit=S[loc['summit']]
    s_wg=S[loc['highGate']]
    s_div=S[loc['divide']]
    s_sh=S[loc['shelter']]
    s_mx=S[loc['mingxing']]
    s_pa=S[loc['forest']]
    s_rest=S[loc['rest']]
    s_brk=S[loc['brook']]
    s_fld=S[loc['fields']]
    s_ex=S[loc['exit']]

    ns_mask=(X>340)&(X<2380)&(Z<540)
    nx,nz=X[ns_mask],Z[ns_mask]
    nd,nj,nsg=signed_project(nx,nz)
    nt=interp(S,nj)
    nh=interp(Y,nj)
    nsd=nd*nsg
    ncur=data[ns_mask]
    nnoise=noise[ns_mask]
    nout=ncur.copy()

    # Smooth fade-in strictly past 拔仙台 & 文公庙梁 (never touches lake or summit platform)
    ns_after=smooth(s_summit+45.,s_summit+125.,nt)*smooth(95.,135.,np.hypot(nx-cx,nz-cz))
    # Smooth side selector: 0 = west/left (-sd, uphill/detour side), 1 = east/right (+sd, valley/vista side)
    nsr=smooth(-8.,8.,nsd)
    # Multi-scale organic gully/spur corrugation along valley walls
    gully_wave=(1.35*np.sin(nt*.044+nsd*.019)+.88*np.cos(nt*.091-nsd*.028)+.45*np.sin(nt*.16+nd*.035))*smooth(14.,52.,nd)

    # --- A & B) 大文公庙 -> 归途垭口 -> 放羊寺: saddle + valley-wall shoulder + deep golden-larch valley + gentle terrace ---
    wa=ns_after*(1-smooth(s_sh+65.,s_sh+155.,nt))
    # West (-sd): broad mountain shoulder supporting the hillside & slope detour smoothly (no floating berm)
    r_west_a=64.+14.*smooth(s_div-40.,s_div+60.,nt)
    s_west_a=.26-.05*smooth(s_div-30.,s_sh-40.,nt)
    # Near 放羊寺 (s_sh), uphill west wall rises gently behind the meadow terrace (matching 43 photo hillside)
    sh_hill_w=np.exp(-((nt-s_sh)/115.)**2)*(1-nsr)*smooth(20.,68.,nd)*(1-smooth(125.,245.,nd))
    # East (+sd): steep valley wall dropping into a deep V-valley, then rising to an opposing valley ridge
    r_east_a=36.*(1-smooth(s_wg,s_div+35.,nt))+22.*smooth(s_wg,s_div+35.,nt)+24.*np.exp(-((nt-s_sh)/70.)**2)
    s_east_a=.44+.12*smooth(s_div-20.,s_div+90.,nt)-.10*np.exp(-((nt-s_sh)/65.)**2)
    fall_west_a=(np.hypot(r_west_a,nd)-r_west_a)*s_west_a
    fall_east_a=(np.hypot(r_east_a,nd)-r_east_a)*s_east_a
    design_a=nh-(fall_west_a*(1-nsr)+fall_east_a*nsr)+gully_wave*.85+smooth(8.,48.,nd)*nnoise*.8
    # Flanking saddle massif on the east (+sd) of 大文公庙 -> 归途垭口 so divide sits in a true mountain saddle
    saddle_peak_w=np.exp(-((nt-(s_div-18.))/105.)**2)*nsr*smooth(26.,76.,nd)*(1-smooth(145.,270.,nd))
    design_a+=saddle_peak_w*(22.5+3.2*np.sin(nt*.06+nd*.04))
    # Opposing high ridge across the deep eastern larch valley (between divide and shelter, like bykeer 7/8/9)
    opp_ridge_w=smooth(s_div+15.,s_div+85.,nt)*(1-smooth(s_sh+30.,s_sh+125.,nt))*nsr*smooth(155.,235.,nd)*(1-smooth(290.,390.,nd))
    design_a+=opp_ridge_w*(42.0+4.5*np.sin(nt*.038-nd*.025))
    # Wooded/rocky hillside backdrop rising immediately behind 放羊寺 west meadow rim
    design_a+=sh_hill_w*(15.5+2.0*np.sin(nt*.09+nd*.05))
    # Broad blend envelope so the 2338m base hole under divide is completely filled into natural mountain mass
    env_max_a=340.*(1-nsr)+365.*nsr
    env_a=wa*(1-smooth(24.,env_max_a,nd))*smooth(2.5,11.,nd)
    nout=nout*(1-env_a)+design_a*env_a

    # --- C & D) 放羊寺 -> 明星寺依崖 -> 平安寺观云山梁 -> 林间驿地交错沟壑 ---
    wb=smooth(s_sh+25.,s_sh+115.,nt)*(1-smooth(s_rest-55.,s_rest+45.,nt))
    # 明星寺 (~2880m, s_mx): sheer granite cliff buttress rising immediately on west (-sd), deep valley on east (+sd)
    mx_env=np.exp(-((nt-s_mx)/72.)**2)
    pa_env=np.exp(-((nt-s_pa)/88.)**2)
    # Default shoulder/ridge slope transitioning from 放羊寺 -> 明星寺 -> 平安寺 -> 林间驿地
    r_west_b=38.-14.*pa_env-18.*mx_env
    r_east_b=30.-12.*pa_env
    s_west_b=.34+.18*pa_env
    s_east_b=.44+.16*pa_env
    fall_b=(np.hypot(r_west_b,nd)-r_west_b)*s_west_b*(1-nsr)+(np.hypot(r_east_b,nd)-r_east_b)*s_east_b*nsr
    # Interlocking lateral spurs and forested gullies (山梁与沟壑交错) between 平安寺 and 林间驿地
    interlock=smooth(s_pa-30.,s_pa+45.,nt)*(1-smooth(s_rest-20.,s_rest+60.,nt))
    spur_rib=interlock*smooth(16.,58.,nd)*(1-smooth(185.,310.,nd))*(3.8*np.sin(nt*.042+nsd*.016)+2.2*np.cos(nt*.082-nsd*.024))
    design_b=nh-fall_b+gully_wave*.95+spur_rib+smooth(6.,44.,nd)*nnoise*.85
    # 明星寺 living cliff wall immediately uphill (-sd) starting outside the 10-unit trail/building shelf
    mx_cliff=mx_env*(1-nsr)*smooth(10.5,24.,nd)*(1-smooth(58.,128.,nd))
    design_b+=mx_cliff*(15.0+2.2*np.sin(nt*.14+nd*.09)+.9*nnoise)
    # Distant jagged lower mountain crests across the misty eastern valley viewed from 平安寺 (bykeer 15/16)
    pa_vista_peaks=smooth(s_mx-15.,s_pa-15.,nt)*(1-smooth(s_pa+95.,s_pa+195.,nt))*nsr*smooth(145.,215.,nd)*(1-smooth(290.,400.,nd))
    jagged=1.+.32*np.sin(nt*.078+nd*.03)+.22*np.cos(nt*.15-nd*.05)
    design_b+=pa_vista_peaks*34.0*jagged
    env_b=wb*(1-smooth(18.,345.,nd))*smooth(2.5,11.,nd)
    nout=nout*(1-env_b)+design_b*env_b

    # --- E) 林间驿地 -> 溪谷木桥 -> 山脚梯田 -> 山脚值守站: converging V-canyon opening to cradled valley floor ---
    wc=smooth(s_rest-45.,s_rest+55.,nt)
    # Canyon intensity peaks around 溪谷木桥 (s_brk), widens gently at 山脚梯田 (s_fld) and 山脚值守站 (s_ex)
    canyon_tight=smooth(s_rest-15.,s_rest+75.,nt)*(1-smooth(s_brk+55.,s_fld-10.,nt))
    foot_cradle=smooth(s_brk+35.,s_fld+10.,nt)
    # Tight V-gorge wall start distance: 12 units in canyon, widening to 42 units at fields/exit valley floor
    wall_start=12.*canyon_tight+42.*foot_cradle+22.*(1-canyon_tight)*(1-foot_cradle)
    wall_rise=smooth(wall_start,wall_start+115.,nd)*(1-smooth(235.,385.,nd))
    # At 溪谷木桥, keep the cross-trail creek channel carved low while canyon flanks rise sharply around it
    k_brk=loc['brook']
    brk_fwd=P[k_brk+1]-P[k_brk-1]; brk_fwd/=np.linalg.norm(brk_fwd)
    brk_v=(nx-P[k_brk,0])*brk_fwd[0]+(nz-P[k_brk,1])*brk_fwd[1]
    creek_slot=1.-.72*np.exp(-(brk_v/15.)**2)*np.exp(-((nt-s_brk)/42.)**2)
    # Beyond exit (-x/-z forward mouth), leave a gentle valley opening (like photo 29/46) while flanking hillsides cradle the station
    ex_dx,ex_dz=nx-P[loc['exit'],0],nz-P[loc['exit'],1]
    mouth_open=1.-.82*smooth(-15.,105.,-ex_dx*.85-ex_dz*.52)*smooth(s_fld+70.,s_ex-20.,nt)
    # Concave canyon + cradled valley floor target elevation (25..36 scene units = +200..290m enclosing walls)
    canyon_h=(34.0*canyon_tight+26.0*foot_cradle+18.0*(1-canyon_tight)*(1-foot_cradle))*creek_slot*mouth_open
    # Subtle side-ravine ridges along the canyon walls
    canyon_rib=(3.0*np.sin(nt*.048+nsd*.022)+1.7*np.cos(nt*.095-nsd*.031))*wall_rise
    # Floor slopes gently across the valley bottom then climbs up the embracing hillsides
    design_c=nh+wall_rise*canyon_h+canyon_rib+smooth(8.,45.,nd)*nnoise*.9
    # Smooth outer transition back into backdrop beyond the enclosing ridges
    env_c=wc*(1-smooth(85.,370.,nd))*smooth(4.,14.,nd)
    nout=nout*(1-env_c)+design_c*env_c

    data[ns_mask]=nout

    # Localized sculpting for 拔仙台 summit platform prow, sheer SE/S granite cliff & knife-edge spur (刀脊):
    # Centered dynamically on 拔仙台 (1907, 620) and kept clear of the NW lake climb & NNE 文公庙梁 trail.
    # Matches aerial refs 17/20-26: gentle NW rocky talus from 大爷海, sheer fractured cliff plunging S/SE/E.
    sx0,sz0=P[loc['summit']]
    sy0=Y[loc['summit']]
    sum_mask=(X>sx0-150)&(X<sx0+280)&(Z>sz0-160)&(Z<sz0+260)
    smx,smz=X[sum_mask],Z[sum_mask]
    smd,smj,_=signed_project(smx,smz)
    sdx,sdz=smx-sx0,smz-sz0
    sr_dist=np.hypot(sdx,sdz)
    # Direction vectors: SE/S sheer cliff (+0.48, +0.88), E-SE knife-edge spur (+0.90, +0.44)
    se_proj=(sdx*.48+sdz*.88)/np.maximum(1.,sr_dist)
    cliff_sector=smooth(.12,.68,se_proj)*smooth(13.5,24.,sr_dist)*(1-smooth(95.,185.,sr_dist))*smooth(8.,20.,smd)
    # Steep fractured granite cliff face plunging below the summit prow
    cliff_drop=(np.hypot(5.5,np.maximum(0.,sr_dist-13.5))-5.5)*1.12
    cliff_rib=1.8*np.sin(sdx*.14-sdz*.11)+1.1*np.cos(sdx*.27+sdz*.21)
    cliff_target=sy0-cliff_drop+cliff_rib+noise[sum_mask]*.85
    # Knife-edge ridge spur (刀脊) jutting ESE along (+0.90, +0.44) from the summit cliff prow
    ku=sdx*.90+sdz*.44
    kv=-sdx*.44+sdz*.90
    blade_along=smooth(16.,38.,ku)*(1-smooth(105.,180.,ku))
    blade_h=sy0-2.5-(ku-16.)*.36-(np.hypot(4.2,np.abs(kv))-4.2)*.96+noise[sum_mask]*.9
    blade_w=blade_along*(1-smooth(8.,58.,np.abs(kv)))*smooth(8.,20.,smd)
    sm_cur=data[sum_mask]
    # Apply sheer cliff cut only where it steepens the SE/S face, never raising over the trail
    sm_out=sm_cur*(1-cliff_sector*.88)+np.minimum(sm_cur,cliff_target)*(cliff_sector*.88)
    # Raise the sharp knife-edge spur along the ESE edge
    sm_out=sm_out*(1-blade_w)+np.maximum(sm_out,blade_h)*blade_w
    data[sum_mask]=sm_out

    data=gaussian_filter(data,.76)
    # Shallow cut across the sides of two ridges, with separate, walkable alternate paths.
    branches=[]
    for start,end,offset,sink,kind in [('plane','saddle',142,8,'wind'),('divide','shelter',115,3,'slope')]:
        a,b=loc[start],loc[end]
        f=np.linspace(0,1,161)
        s=S[a]+f*(S[b]-S[a])
        q=np.stack([np.interp(s,S,c) for c in P.T],axis=1)
        v=(P[b]-P[a])/np.linalg.norm(P[b]-P[a])
        gap=np.sin(np.pi*f)
        # The sheltered route must actually be gentler. Parameterise height
        # by its own arc length, even as the displayed route distance follows s.
        if kind=='wind':
            # Carry the sheltered traverse over broad spurs, smoothing sharp
            # turns before offsetting so its terrace cannot cut the crest.
            chord=P[a]+f[:,None]*(P[b]-P[a])
            q=chord+.55*(gaussian_filter1d(q, 5, axis=0)-chord)*smooth(0,.45,gap)[:,None]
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
        if kind=='wind':
            # Match the saddle tangent at the fork before descending.
            ys=gaussian_filter1d(ys, 5)
            ys+= (Y[a]-ys[0])*(1-smooth(0,.13,u))
            ys+= (Y[b]-ys[-1])*smooth(.88,1,u)
        ys-=sink*gap
        mask=(X>q[:,0].min()-70)&(X<q[:,0].max()+70)&(Z>q[:,1].min()-70)&(Z<q[:,1].max()+70)
        d,k=project(q,X[mask],Z[mask])
        h=interp(ys,k)
        # The alternate traverse hugs a sloping shoulder. Blend broadly into
        # the surrounding flank to avoid a second isolated elevated road.
        ramp=1-smooth(2,68 if kind=='wind' else 39,d)
        ramp*=smooth(0,11,interp(gap,k)*offset)
        main_gap,_=project(P,X[mask],Z[mask])
        ramp*=smooth(2,10,main_gap)
        data[mask]+=(h-data[mask])*ramp
        branches.append(dict(id=kind,start=start,end=end,points=[[round(x,3),round(z,3),round(u,5)] for (x,z),u in zip(q,f)]))
        if kind=='wind':
            wind_line=q.copy()
    # Ease sharp cross-slope changes near switchbacks. Leave the side
    # walls rough, and keep the crossfall continuous through the bends.
    band=(X>P[:,0].min()-22)&(X<P[:,0].max()+22)&(Z>P[:,1].min()-22)&(Z<P[:,1].max()+22)
    dist,j=project(P,X[band],Z[band])
    eased=gaussian_filter1d(Y,2.35)
    center=interp(eased,j)-.008*dist**2
    data[band]+=(center-data[band])*(1-smooth(2,15,dist))
    foundations = dict(village=56, exit=52, shelter=24, forest=13, mingxing=10,
                       summit=8, plane=4, lake=4, scree=4, pyramid=5.5)
    for a,i in zip(controls,idx):
        if len(a)<5 or a[6]=="scenic":continue
        radius = foundations.get(a[4], 13 if a[6]=='camp' else 11)
        d=np.hypot(X-P[i,0],Z-P[i,1])
        mask=d<radius*1.65
        weight=1-smooth(radius*.55,radius*1.65,d[mask])
        flat=Y[i]+.014*(Z[mask]-P[i,1])+.01*(X[mask]-P[i,0])
        if a[4]=='village':
            # The last houses extend 38 units from the start. Keep all
            # four corners supported and ease back onto the uphill track.
            street = np.clip(Z[mask]-P[i,1], 0, 39)
            flat += .063*street
            rise = np.maximum(0, d[mask]-39)
            approach = flat + .48*rise*smooth(0, 8, rise)
            flat = np.where(rise>0, np.minimum(data[mask], approach), flat)
            weight = 1-smooth(70, 92, d[mask])
        data[mask]+=(flat-data[mask])*weight
    # Lake lies in a sculpted cirque northwest of 拔仙台. Leave the northwest outlet low;
    # smooth the basin into the alpine shelf while keeping the SW shore trail and climb to 拔仙台 dry & smooth.
    d=np.hypot(X-cx,Z-cz)
    mask=d<86
    l=d[mask]
    theta=np.arctan2(Z[mask]-cz,X[mask]-cx)
    ld_trail,_=project(P,X[mask],Z[mask])
    ramp=smooth(12,50,l)
    bowl=(3590-2000)/8 - .55 + 1.63*smooth(9,14,l)
    ribs=.5+.22*np.sin(theta*4+.74)+.17*np.sin(theta*7+l*.067)
    bowl+=ramp*(9+18*ribs)*smooth(-.25,.48,np.sin(theta))
    bowl_w=(1-smooth(20,68,l))*smooth(5.,15.,ld_trail)
    # Keep immediate lake basin & shore exact inside radius 19
    bowl_w=np.maximum(bowl_w, 1-smooth(14.,20.,l))
    data[mask]+=(bowl-data[mask])*bowl_w
    # High broken amphitheatre on the southeastern bank rising toward 拔仙台 (refs 47/09a), kept clear of trail.
    back=smooth(12,34,Z[mask]-cz+.28*(X[mask]-cx))*np.exp(-((l-46)/26)**2)
    ridge=np.sin(theta*8+.9)*.28+np.sin(theta*19+l*.1)*.18+noise[mask]*.04
    flank=(3590-2000)/8 + (18+8.5*ridge)*back
    data[mask]+=np.maximum(0,flank-data[mask])*smooth(0,.30,back)*smooth(14,30,Z[mask]-cz+.28*(X[mask]-cx))*smooth(9.,22.,ld_trail)
    # Refs 17 and 22. Local +z goes toward the approach, -z out to
    # the red ties. The turf hut and the exposed summit stand on separate benches.
    # This is the same frame as makeSummitMonument in terrain.js.
    yaw=-2.65
    dx,dz=smx-sx0,smz-sz0-10.8
    u=dx*np.cos(yaw)-dz*np.sin(yaw)
    v=dx*np.sin(yaw)+dz*np.cos(yaw)
    # The approach bends past the hut on the right. Across the saddle the
    # exposed left edge runs flush with the ruins, then tapers to the rail.
    rise=smooth(0.,9.,-v)
    side=np.maximum(-u-6.45+.72*rise,u-7.4+2.1*rise)
    lip=np.maximum(side,-v-20.3+np.abs(u+2.2)*.62)
    extent=np.hypot(u,v)
    w=(1-smooth(30,64,extent))*(1-smooth(4,16,v))*smooth(4,12,smd)
    down=np.maximum(0,lip)
    rib=.25*np.sin(v*1.27+u*.29)+.14*np.sin(u*1.03-v*.4)
    depth=(1.95+rib)*down
    depth*=1-.69*smooth(2,12,u)*(1-smooth(9,19,-v))
    bench=sy0-.34+2.65*rise-.045*np.maximum(0,v-4)
    cliff=bench-depth
    edge=np.minimum(cliff,data[sum_mask])
    target=cliff+(edge-cliff)*smooth(2,15,down)
    data[sum_mask]+=(target-data[sum_mask])*w
    # The final climb gains 167 m over a short zigzag. Keep its
    # gradient even between the dry shore and the summit terrace.
    d,j=project(P[loc['lake']:loc['summit']+1],X[sum_mask],Z[sum_mask])
    run=interp(S[loc['lake']:loc['summit']+1],j)-S[loc['lake']]
    length=s_summit-S[loc['lake']]
    climb=Y[loc['lake']]+(sy0-Y[loc['lake']])*np.clip((run-4)/(length-12),0,1)
    data[sum_mask]+=(climb-data[sum_mask])*(1-smooth(3,9,d))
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
    sculpt_flanks(data, branches, noise)
    sculpt_third_ridge(data, wind_line)
    return data,branches

def main():
    data,branches=terrain()
    assert np.all(np.abs(data*80)<32767)
    np.rint(data*80).astype('<i2').tofile(BASE/'pass-v14.bin')
    marks=[dict(id=a[4],name=a[5],kind=a[6],sample=int(i),**({'alias':a[7]} if len(a)>7 else {})) for a,i in zip(controls,idx) if len(a)>4 and a[6] != "scenic"]
    scenic=[dict(id=a[4], name=a[5], kind="mark", sample=int(i))
            for a,i in zip(controls,idx) if len(a)>4 and a[6]=="scenic"]
    path=np.round(P,3).tolist()
    with (BASE/'traverse.js').open('w') as f:
        print('// Generated by scripts/v14/build-landscape.py. Fictional level coordinates only.',file=f)
        for name,content in [('LANDMARKS',marks),('SCENIC',scenic),('LINE',path),('BRANCHES',branches)]:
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
