# newdee-dataviz · 【新小蝶】数据可视化

为 QwenPaw / 新小蝶控制台提供面向问数与 BI 分析场景的可视化渲染插件。**零修改本体源码**，内置全量 ECharts 图表引擎、增强交互数据表与 KPI 指标卡，由模型根据数据特征自行选择合适的图表与版式呈现。

## 核心能力

- **全量 ECharts 渲染（`` ```echarts ``）**：完整内置 `echarts`（无需外网 CDN），模型可直接输出标准 ECharts `option` JSON，支持柱状图、折线图、面积图、双轴组合图、饼图/环形图、雷达图、散点图、漏斗图、热力图、仪表盘、桑基图、矩形树图、旭日图、箱线图、K 线图等全系列图表。
  - 自动跟随宿主浅色 / 深色主题；
  - 支持 **图表 / 明细 / 源码** 三视图切换（自动从 `dataset`、坐标轴系列、饼图、漏斗、桑基图提取表格明细）；
  - 支持 **导出高清 PNG** 与 **导出 UTF-8 BOM CSV**；
  - 支持 **点击数据项下钻追问**：点击图元后弹出操作条，一键向当前会话发起追问。
- **增强数据表（`` ```datatable ``）**：支持搜索过滤、多列点击排序、分页、数值/货币/百分比/涨跌同比（红绿高亮）/徽标格式化与一键导出 CSV。
- **KPI 指标卡（`` ```kpi ``）**：自适应网格展示核心指标、同比/环比趋势箭头与备注。
- **安全与隔离**：严格纯 JSON 解析（过滤原型污染键与内联 JS 函数字符串），完美兼容桌面端 CSP；仅对 Console 请求按需注入极简提示词，不影响定时任务、子智能体与外部 IM 频道。

## 安装与打包

### 方式 A：上传 ZIP 安装（推荐）

在控制台 **扩展 → 安装插件 → 上传 ZIP** 上传 `newdee-dataviz-1.0.0.zip` 即可。

### 方式 B：本地开发构建与校验

```bash
cd frontend/newdee-dataviz
npm install
npm run build
npm test
cd ../..
pytest -v frontend/newdee-dataviz/tests/test_plugin.py
qwenpaw plugin validate frontend/newdee-dataviz
```

### 打包命令（排除源码与开发依赖）

```bash
cd frontend && zip -r /tmp/newdee-dataviz-1.0.0.zip newdee-dataviz \
  -x "*node_modules*" -x "*__pycache__*" -x "*.pyc" -x "*.DS_Store" \
  -x "newdee-dataviz/src/*" -x "newdee-dataviz/scripts/*" -x "newdee-dataviz/tests/*"
```
