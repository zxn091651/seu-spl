《梧桐之下》空间数据
https://seu-spl.xnzheng.cv/data/

地图数据 © OpenStreetMap contributors
https://www.openstreetmap.org/copyright
原始地图范围包括四牌楼校区及其周边道路、街区、水系。
https://www.openstreetmap.org/relation/16272607
本目录中的衍生空间数据库按 Open Database License 1.0（ODbL）提供。
https://opendatacommons.org/licenses/odbl/1-0/
许可范围为数据库。音乐、影片、图片、校名与标识另见作品署名。

本项目是独立的三维艺术作品。建筑、道路和水体经过取舍与概化。部分名称、
楼层、楼高、立面、树种、植栽位置、周边街区及附楼均含推定或艺术设计。
不得将虚拟轨道或模型当作实测资料用于导航、施工、无障碍通行或安全评估。

文件一览

grounds.json
    覆盖主校区、校西、沙塘园、成园、文昌五个片区。
    zones 为片区边界，paths 为路网，greens 为绿地等要素，context 为街区轮廓，
    links 为东西片区之间的水系及桥梁参考线，buildings 为处理后的建筑组。
    建筑组共 143 组，其中 111 组以公开地图轮廓为基础，另有 32 组为依据校舍资料和影像推定的体量。
    estimated 为 true 的记录只提供本地占位编号，与实际 OSM 对象无关。
    多个相连体量可计为同组，树木和装饰物另行建模。
    校西群英楼按校方资料采用 16 层，荟萃楼暂按 16 层表现。宿舍、附房和部分院落的立面与高度为估算。
    三维建筑共用一套几何生成程序。视频、网页、路线图与相册均从本版场景导出。
    百年鼎位于大草坪十字路口，是独立雕塑，列入沿途第 7 处选景。

campus.json
    为网页导览和三维漫游提供场景坐标、相机与时间轴。
    duration 为 168 秒，fps 为影片每秒帧数，sampleRate 为相机每秒采样数。
    distance 为虚拟轨道总长，按米计。停车后步行不再增加轨道里程。
    track     按里程等距采样的轨道中心线，依次为 x、y、z 和局部向上单位向量三分量。
    frames    12 Hz 相机采样，包含首尾时刻。每行为镜头位置三分量、前向三分量、
              上向三分量、水平视野角（度）、当前里程（米）。158.25 秒处切镜。
    buildings 含本地序号、OSM 参考号、名称、片区、轮廓、内院、模型高度及估计层数。
              高度以模型标称值为准，装饰构件可能超出该高度。英文名仅供辨认。
              time 与 railTarget 是轨上观察建议，orbitEye 与 orbitTarget 是独立观察机位。
    stops     62 个选景，按 t（秒）排序。pos 指向观赏目标，可能在镜头侧方。
              image 从网站根目录解析。重复经过同一地点时选用不同的机位。
    chapters  16 个段落，t 为段落起点，note 为与该处相应的行车文字。
    trees     每行为 x、y、模型高度、示意色组。包括临街环境树木，非树木普查结果。
    paths、zones、water、river、bridge 分别用于路网、分区、水面、河流及桥梁显示。

chapters.json
    轻量版章节索引，含时长、总里程、树木、建筑组与选景统计。

track.geojson
    单个 LineString Feature，依次为经度、纬度和模型离地高度（米）。
    第三维为本片自定的场景相对值，不是椭球高或海拔。没有轨道及列车的实物原型。

坐标约定

除 GeoJSON 外，平面坐标均为局部右手坐标（米），正 y 沿校园中轴线大致向北，
正 x 大致向东，正 z 向上。原点约在南门。换算使用局部近似，不作大范围测量。

    a = 0.058 弧度
    经度 = 118.788866 + (x cos(a) + y sin(a)) / 94440
    纬度 =  32.055466 + (y cos(a) - x sin(a)) / 110890

处理后的源轮廓与重建脚本可在本站源码包中的 film/grounds.json、film/survey.py、
film/districts.py、film/itinerary.py、film/sightlines.py 查阅。影片和地图同一时刻的
位置使用相同的时间轴，不同显示方式采用的视角、曝光和细节精度有所区别。
