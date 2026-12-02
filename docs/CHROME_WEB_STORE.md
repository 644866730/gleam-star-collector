# Chrome Web Store & Edge Add-ons 上架指南

本文档用于帮助你在 **Chrome 网上应用店（Chrome Web Store）** 和 **Microsoft Edge 加载项商店** 顺利提交并通过审核，包含打包命令、隐私政策链接、权限理由填写模板与审核避坑清单。

---

## 一、上架前准备与打包

1. **确认版本号**：更新 `manifest.json` 和 `package.json` 中的 `version`（如 `0.1.0` → `0.1.1`），保持两者一致。
2. **打包上架 ZIP**（如需额外预置其他自定义工作台域名，可传入环境变量 `EXTENSION_SITE_ORIGINS`）：
   ```bash
   npm test
   npm run build:zip
   ```
3. **上传产物**：`dist-package/gleam-star-collector-v<version>.zip`。
   > 注意：务必上传 `build:zip` 生成的压缩包（根目录直接包含 `manifest.json`），不要直接压缩整个仓库目录。

---

## 二、商店基础信息模板（Store Listing）

### 1. 扩展名称与简介
- **名称（中文）**：`Gleam Star 电商采图助手`
- **名称（英文可选）**：`Gleam Star Reference Collector`
- **简短说明（≤ 132 字符）**：
  - 中文摘要由 Chrome 从 [manifest.json](../manifest.json) 的 `description` 读取。商店长说明用操作步骤介绍选图、采图篮和导入，避免罗列平台名。[Chrome 商店关键词规范](https://developer.chrome.com/docs/webstore/troubleshooting/#keyword-stuffing)
  - English: `Select images or capture part of a page, collect them in the side panel, then download your selection or import it into Gleam Star.`
- **类别（Category）**：`Productivity`（效率工具）或 `Workflow & Planning`
- **主页网址（Homepage URL）**：`https://github.com/644866730/gleam-star-collector`
- **支持网址（Support URL）**：`https://github.com/644866730/gleam-star-collector/issues`
- **隐私权政策网址（Privacy Policy URL）**：
  - 0.2.0 对应的公开政策为 [PRIVACY.md](https://github.com/644866730/gleam-star-collector/blob/v0.2.0/PRIVACY.md)。以后更新政策时同步更换商店中的版本链接。

#### 中文商品说明

在商品页打开 Gleam Star 侧边栏，勾选想留下的图片。需要保留局部细节时，点「截屏」并在当前网页拖动框选，松开鼠标即可把选区加入候选图片。

跨页面比较素材时，先把图片加入「采图篮」。整理好顺序后，点下载按钮即可把单张图片保存为文件，或把多张图片一次下载为 ZIP。截图裁剪和打包都在浏览器内完成。

要继续设计，打开并登录 Gleam Star 工作台，在侧边栏选择导入位置。你可以把参考图送入图片生成、放到无限画布上自动编组，或交给商品图工坊等工具处理。

### 2. 商店视觉素材规格清单
| 素材 | 尺寸要求 | 状态 / 建议 |
|---|---|---|
| 商店图标（Store Icon） | `128 × 128` PNG | 已就绪：`icons/icon-128.png` |
| 展示截图（Screenshots） | `1280 × 800` 或 `640 × 400` PNG/JPG（1~5 张） | 建议截 3 张：① 商品页 + 右侧 Side Panel 选图；② 导入到「普通图片生成 / 爆款图复刻」效果；③ 跨页采图篮 / 快速教程弹窗 |
| 小型宣传图（Small Promo Tile） | `440 × 280` PNG/JPG | 推荐上传，提高商店展示效果 |

---

## 三、隐私实践（Privacy Practices）审核填表模板

Chrome Web Store 对每一项权限都会要求填写英文（或清晰英文+中文）用途说明。可直接复制以下模板填写：

### 1. Single Purpose Description（单用途说明）
> **English (Recommended):**  
> Gleam Star Collector helps users collect visual references from webpages. They select images or crop a visible region, then save the selection locally or send it to their chosen Gleam Star workspace.

### 2. Permission Justifications（权限用途逐项说明）

- **`activeTab`**  
  Used to read the active tab's URL/title and inject the read-only image scanner only when the user opens the Side Panel or triggers a scan/import action.
- **`scripting`**  
  Used to inject the on-demand image extraction script (`content/extractor.js`) or area screenshot cropper (`content/area-capture.js`) into the user's active tab and dynamically register the same-origin receiver bridge (`content/gleam-bridge.js`) on custom Gleam Star workspace domains explicitly bound by the user.
- **`sidePanel`**  
  Displays the extension's main image-picking interface inside Chrome's native right-hand Side Panel so users can browse product pages without obstruction.
- **`tabs`**  
  Used to detect open Gleam Star workspace tabs for direct local file delivery, optionally focus the workspace tab for import, and update the Side Panel when the user switches tabs. No browsing history is logged or sent externally.
- **`storage`**  
  Stores user preferences (high-res preference, auto-switch, long-image slicing, dismissed onboarding tip, bound workspace origins) in `chrome.storage.local` and temporary cross-page basket / area capture items in `chrome.storage.session`.
- **`contextMenus`**  
  Adds grouped right-click menu items to send a single image directly to Gleam Star workflows (across 5 categories) or trigger area screenshot capture.
- **`offscreen`**  
  Uses a Manifest V3 Offscreen Document (`OffscreenCanvas`) to convert downloaded images (such as AVIF or animated formats) into static PNG/JPG/WebP, crop user-selected area captures, and optionally slice ultra-tall product detail images locally on the user's device.
- **`declarativeNetRequestWithHostAccess`**  
  Temporarily attaches session-scoped `Referer` headers (`tabIds: [-1]`) strictly while downloading user-selected images from e-commerce CDNs that enforce hotlink protection; rules are removed immediately after the download completes.
- **`host_permissions` / `optional_host_permissions`**  
  Required hosts cover supported image source sites, their image servers, and Gleam Star workspaces, including localhost for self-hosted use. Other source sites or custom workspace origins are requested individually. If temporary access expires after a tab switch, clicking Capture again in the side panel requests optional `<all_urls>` for `captureVisibleTab`. The user can instead initiate a capture from the active tab's context menu or keyboard shortcut.

### 3. Remote Code（远程代码声明）
- 选择：**`No, I am not using remote code`**
- 说明：所有 JavaScript 均通过 `esbuild` 在构建阶段静态打包进扩展包内，不包含 `eval`、`new Function` 或任何远程脚本加载。

### 4. Data Usage Certifications（数据使用勾选）
- 0.2.0 申报 **网站内容（Website content）** 和 **网络记录（Web history）**。扩展处理来源网址、标题、图片与用户主动截取的网页画面。选择导入时，工作台接收所选图片及来源信息。[Chrome 用户数据说明](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)
- 本机待传批次在 15 分钟后失效，扩展在下次读取批次或列出待传任务时删除过期记录。
- 勾选底部三项合规认证（遵守 Chrome Web Store Limited Use 政策、不出售或转让用户数据、不用于无关用途或信用评估）。

---

## 四、审核常见避坑提示

1. **避免提交含 `http://localhost/*` 引起审核员疑惑？**
   - `manifest.json` 保留 `http://localhost/*` 和 `http://127.0.0.1/*` 方便本地开发者联调，Chrome Web Store 允许该声明；如果你只想面向线上正式站上架，也可以在发布分支或打包前确认说明“支持自托管本地与线上 Gleam Star 工作台”。
2. **给审核员提供清晰演示说明（Reviewer Notes）**：
   - 在审核备注里附上一段简短操作步骤：打开任意含图片的网页（例如电商商品页或公开图片页）→ 点击扩展图标打开右侧 Side Panel → 勾选图片 → 展示本地提取与「快速使用教程」弹窗，无需第三方付费账号也能验证基本功能。
3. **版本升级注意同步协议**：
   - 本扩展与工作台前端通过 `EXTENSION_PROTOCOL_VERSION` 通信；如工作台前端与扩展同时升级协议，请先确认前端已同步上线并更新主仓库的 submodule 提交指针。
