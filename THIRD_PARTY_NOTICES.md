# 素材与第三方声明

项目自有程序代码使用 [GPL-3.0-only](LICENSE)。下列素材和第三方组件单独列明，原有版权与许可声明继续适用。

## 游戏素材

本次源码授权不涵盖 `public/art/` 下的美术与地形资源、`docs/` 中的截图和游戏剧情原文。如需单独使用或随修改版分发这些内容，请核对相应授权或替换为有权使用的素材。剧情触发、状态更新和界面展示等程序逻辑仍适用 GPL 第 3 版。

## 配乐

`public/js/music-v14.js` 中的主界面进行曲《铁脊》与山行环境配乐《山脊呼吸》为本项目原创程序化合成，不含第三方录音、采样或既有旋律，适用本项目的 GPL-3.0-only 许可。

## Three.js

`public/vendor/three.module.js`、`public/vendor/GLTFLoader.js` 与 `public/vendor/BufferGeometryUtils.js` 来自 [Three.js r160](https://github.com/mrdoob/three.js/tree/r160)，版权所有 © 2010–2023 Three.js 作者。分发时请保留随附的 [MIT 许可全文及版权声明](public/vendor/three.LICENSE.txt)。

## 地形数据

### OpenStreetMap 与 SRTM

塘口至大爷海的游戏控制点参考资料包中由 OpenStreetMap 关系 10548040 等整理的路线剖面和 SRTM 高程，经过拟合、简化和关卡调整。路线数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，按 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。拟合控制点与生成的路线数据库沿用 ODbL 1.0。原照片仅作造型参考。

### Copernicus DEM GLO-30 与 Sentinel-2 L2A

`public/shared/qinling-v11.bin` 由 GLO-30 数据重采样生成。`public/art/foothills.bin` 从相邻四幅 GLO-30 高程图中按 9 角秒网格提取外围山脊。`public/shared/pass-v14.bin` 以 GLO-30 为底图，经 Blender 重建局部山脊、湖盆、峰台和溪谷。`public/art/surface-cover.bin` 由 Copernicus Sentinel-2 L2A 真彩色卫星影像提取地表覆盖分布生成。参见 [Copernicus DEM 数据目录及许可入口](https://registry.opendata.aws/copernicus-dem/) 与 [Copernicus Sentinel 数据条款](https://dataspace.copernicus.eu/)。

produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. Contains modified Copernicus Sentinel data (2025).

### Mapzen Terrain Tiles

旧版 `public/shared/terrain.bin` 与 `route-data.js` 中的高程数据使用了 [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) 的 Terrarium 瓦片。详见 [Mapzen 数据来源和署名说明](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)。

Global GMTED2010 and SRTM terrain data courtesy of the U.S. Geological Survey. Global ETOPO1 terrain data courtesy of the U.S. National Oceanic and Atmospheric Administration.

## Node.js

Windows 独立包另附 Node.js 运行时。其许可和随附组件声明见独立包内的 `runtime/LICENSE.txt`。
