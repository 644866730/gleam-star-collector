# 采图助手图标源稿

主图使用钴蓝底、两张叠放的照片和金色四角星。16 像素版将后层照片简化为一条浅蓝短边，加粗前景相框。

| 源稿 | 使用位置 | 导出尺寸与留白 |
| --- | --- | --- |
| [叠放照片](collector-icon.png) | 高分屏工具栏、侧边栏、扩展管理页和商店 | 从源稿横坐标 62、纵坐标 79 起截取 1125 × 1099 像素。24、32、48、128 像素画布的主体边长分别为 22、30、44、96 像素，居中放置，四边透明。 |
| [工具栏简化版](collector-icon-toolbar.png) | 16 像素工具栏 | 源稿已裁正为 256 × 256 像素，直接缩至 16 × 16。 |

运行时 PNG 存在 `icons/`。商店商品详情使用与扩展包相同的 `icons/icon-128.png`。

## 内置生图模型使用的提示词

### 主图

```text
Use case: logo-brand. Redesign the provided Gleam Star browser extension icon into a premium, purpose-readable mark for collecting product reference images from different pages into an image basket. Use the reference only for brand continuity: saturated cobalt blue, a four-point gleam, a touch of sun gold. Make one centered front-facing icon on true transparent background, square 1:1. A rich ultramarine-to-cobalt rounded-square enamel tile with refined, almost flat shading. Center the bold white silhouette of two slightly offset photographic prints: the clean upright front print has one deeply blue negative-space sky and one strong single white mountain silhouette across its lower half, the second print is just one purposeful ice-blue offset edge toward upper left. A single crisp warm golden four-point star sits at the upper right of the photo window in place of a sun, generous dark blue behind it. Make the gold gleam and the photo readable even at 16 px. Use substantial graphic weights, clear open counters, wide negative space, optically balanced silhouette and rounded corners. The front photo is large and simplified, covering around three quarters of the tile; the tile fills most of the canvas and is surrounded by even transparent clearance. Fine craft with a subtle tonal edge only; a contemporary design-tool app icon. No letters, numbers, text, dots, extra stars, mini symbols, grids, third card, shopping bag, cart, arrows, checkerboard, mocks, external shadows, chrome hardware or scene. Deliver a single finished icon, straight on.
```

### 16 像素工具栏版

```text
Use case: logo-brand. Make a special optical-size version of the attached blue Gleam Star photo-collector icon, specifically the tiny 16 x 16 Chrome toolbar version. Render one square high-resolution master on transparent outside, directly facing the viewer. Preserve the cobalt rounded-square tile and the white landscape-photo pictogram with a golden four-point gleam in its upper right. REDRAW its inside geometry for a 16-pixel grid. A bold, immediately recognizable single white front photo frame with square-ish optical corners takes 80 percent of the tile. Use just ONE continuous bold horizontal white-sided mountain / angular peak, one broad simple negative-space cobalt sky, one large warm-yellow four-point glint (roughly 4 to 5 of the 16 target pixels). Simplify the back photo drastically: a single short, detached ice-blue horizontal tab near the top hints at the second print, with at least one dark-blue target pixel to the white front frame, or omit the tab if needed. White frame edge thickness should be equivalent to 1.5-2 of the 16 target pixels. Strong silhouette, front frame centered/aligned to a pixel grid, smooth clean flat ink colors with extremely subtle shading. Use slightly brighter royal cobalt as the tile, not black, sufficient contrast on dark chrome toolbars. This must feel like exactly the same app as the reference at a tiny size. No letters, numbers, dots, extra stars, extra lines, illustrations, extra tiles, screenshots, design board, checkers, or pixel-grid overlays. One finished icon only with genuinely transparent exterior, a near-canvas-filling tile, no cast shadow.
```
