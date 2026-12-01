# 隐私政策 / Privacy Policy

**生效日期 / Effective Date:** 2026-11-30  
**扩展名称 / Extension Name:** Gleam Star 电商采图助手 (Gleam Star Collector)  
**项目主页 / Project Home:** https://github.com/644866730/gleam-star-collector

> [中文版](#一中文隐私政策) | [English Version](#2-english-privacy-policy)

---

## 一、中文隐私政策

Gleam Star 电商采图助手（以下简称“本扩展”）非常重视您的隐私与数据安全。本隐私政策清晰说明本扩展在您浏览器中处理哪些信息、为何需要相应权限、以及您的控制权。

### 1. 核心隐私原则

- 扩展没有读取 Cookie 值、密码或支付信息的权限或功能。读取来源图片时，浏览器可能按该来源网站的规则随请求附带现有登录凭据。对于校验来源的图片服务，请求可能同时带上商品页网址作为 Referer。
- **仅在用户主动操作时本地运行**：只有在您主动打开右侧 Side Panel 侧边栏、点击扫描/刷新/加载详情、点击导入按钮或右键菜单发送图片时，本扩展才会读取当前标签页中已加载的候选图片。
- **不收集任何统计或广告数据**：本扩展不包含任何第三方统计 SDK、广告追踪器或行为分析代码，不会将您的浏览历史上传至任何第三方服务器。
- **纯本地转码与同源投递**：所有图片下载、格式标准化（如 AVIF/动图转静态 PNG/JPG/WebP）、尺寸压缩及超长详情图切屏操作均在您本地浏览器内（OffscreenCanvas）完成，仅投递到您明确打开或绑定的 Gleam Star 工作台标签页。

### 2. 本地处理的数据类型与存储期限

| 数据类型 | 触发条件 | 处理与存储位置 | 保留期限 |
|---|---|---|---|
| 来源页网址、标题、商品信息及候选图片链接和尺寸 | 打开侧边栏、在侧边栏开启时切换页面或主动刷新 | 扩展读取当前页面，向来源网站或图片服务器请求图片预览。标签页信息也用于定位可接收图片的工作台 | 当前扫描结果随页面更新。加入采图篮或发起导入的内容按下列规则处理 |
| 区域截图画面 | 仅当用户主动点击「截屏」、右键页面「框选网页区域截屏」或按 `Alt+Shift+X` 并拖动框选区域 | 通过浏览器本地 `captureVisibleTab` 与 OffscreenCanvas 完成裁剪并暂存于侧边栏内存及 `chrome.storage.session`，仅在用户主动点击导入或保存本地时使用 | 关闭对应标签页或浏览器后自动清除 |
| 选中的图片及来源信息 | 点击导入、保存本地或使用图片右键菜单 | 在本地转换图片或打包为 ZIP，导入时通过工作台标签页投递文件；暂时无法投递时保存在本机 IndexedDB | 续传成功或手动丢弃时删除。待传批次在创建 15 分钟后失效，扩展下次读取该批次或列出待传任务时删除过期记录 |
| 跨页采图篮 | 仅当用户主动点击「+ 采图篮」 | 浏览器会话存储 `chrome.storage.session` | 关闭浏览器后自动清空，或随时点击「清空篮」删除 |
| 扩展偏好设置与已绑定工作台域名 | 用户主动修改设置或点击「绑定此站」 | 浏览器本地存储 `chrome.storage.local` | 保留至您手动移除或卸载扩展 |

### 3. 浏览器权限用途说明

本扩展遵循最小权限原则，所有声明的权限仅用于实现核心采图与本地回传功能：

| 权限 | 用途说明 |
|---|---|
| `activeTab` | 在您主动操作时读取当前活动标签页的 URL 与标题，并向当前页注入只读图片扫描脚本。 |
| `scripting` | 按需向当前浏览页注入图片提取脚本（`extractor.js`），以及为您手动绑定的自定义 Gleam Star 工作台域名动态注册同源接收桥接（`gleam-bridge.js`）。 |
| `sidePanel` | 在浏览器右侧打开原生 Side Panel 侧边栏，不遮挡左侧网页内容。 |
| `tabs` | 识别已打开的 Gleam Star 工作台标签页、导入完成后按设置切回工作台，以及响应页面切换更新候选图列表（不记录或上传浏览历史）。 |
| `storage` | 在本地保存您的偏好设置（高清原图优先、自动切回工作台、超长图切分、已绑定工作台域名、首次引导状态）和跨页采图篮。 |
| `contextMenus` | 为网页添加右键菜单「发送图片到 Gleam Star」（按 5 大功能分类直达）及「框选网页区域截屏（Gleam Star）」。 |
| `offscreen` | 使用 Chrome Manifest V3 Offscreen Document 在后台本地完成图片解码、AVIF/WebP 标准化转码、区域截图裁剪与超长详情图按屏切分。 |
| `declarativeNetRequestWithHostAccess` | 仅在用户主动导入或加载受限预览图期间，为目标图片 CDN 添加临时会话级 `Referer` 请求头（`tabIds: [-1]`），导入结束后立即移除规则，以兼容电商图片防盗链机制。 |
| `host_permissions` | 覆盖常用国内电商及图片 CDN 域名、受支持的工作台站点及本地开发地址，实现工作台开箱自动连接并避免采图时反复弹窗询问授权。 |
| `optional_host_permissions` | 当您在未预置的独立站采图、跨标签页使用侧边栏「截屏」，或需要绑定自定义工作台域名时，仅在您明确点击授权后按需申请对应主机权限。 |

### 4. 数据共享与披露

扩展仅将网页内容和来源网址用于预览、采图及向所选工作台导入。来源网站和图片服务器会收到相应的图片请求。工作台会接收用户导入的文件和来源信息，并按其所在服务的隐私政策处理后续上传或生成。扩展不出售用户数据，不将其用于广告、信用评估或贷款。通过浏览器 API 获取的数据遵守 Chrome 网上应用店的有限使用要求。

### 5. 您的控制权与数据清除

- 您可以随时在扩展设置（右上角 `⚙`）中查看并移除已绑定的自定义工作台域名、关闭「自动切回工作台」或「默认自动切分超长详情图」等选项。
- 您可以随时在浏览器扩展管理页禁用或卸载本扩展；卸载后，浏览器将自动彻底清除本扩展在 `chrome.storage` 和 IndexedDB 中保存的全部本地数据。

### 6. 政策更新与联系方式

如本扩展新增涉及数据处理的功能，我们将同步更新本隐私政策并在项目仓库中注明最新生效日期。如有任何隐私相关问题或建议，请通过 GitHub Issues 联系我们：  
https://github.com/644866730/gleam-star-collector/issues

---

## 2. English Privacy Policy

Gleam Star Collector ("the Extension") respects your privacy and is designed with strict local-first boundaries. This policy explains what data the Extension processes, how permissions are used, and how you control your data.

### 1. Core Privacy Commitments

- The Extension has no permission or feature for reading cookie values, passwords or payment information. The browser may attach existing credentials to image requests according to the source site's rules. An image server that validates the referring page may also receive the product page URL as the Referer.
- **Strictly User-Initiated Processing:** The Extension only scans images on the active page when you explicitly open the Side Panel, trigger a refresh/auto-scroll, click import, or use the image context menu.
- **No Analytics, Telemetry, or Tracking:** The Extension contains zero third-party analytics SDKs, advertising trackers, or remote code execution. Your browsing history is never logged or transmitted to any external analytics server.
- **Local Image Normalization & Same-Origin Delivery:** Image downloading, static PNG/JPG/WebP conversion, resizing, and tall detail-image slicing happen entirely locally inside your browser using an MV3 Offscreen Document (`OffscreenCanvas`). Files are delivered only to the Gleam Star workspace tab you explicitly opened or bound.

### 2. Data Processed Locally & Retention

- While the side panel is open, the Extension reads the current page URL, title, available product information, image URLs and dimensions. It requests previews from the source site or image host and uses tab information to locate a receiving workspace. The current scan is refreshed when switching pages. Items added to the basket or imported are handled as described below.
- **Area Screenshot Captures:** Triggered only when you click "截屏" (Capture), use the page right-click menu, or press `Alt+Shift+X` and drag a region. Cropped locally via `captureVisibleTab` + `OffscreenCanvas`, kept only in memory / `chrome.storage.session` until the tab or browser closes, and used solely when you click import or local download.
- **Selected Images & Local ZIP Downloads:** When you import selected images, download locally, or use the image context menu, the Extension converts the files (or builds a local `.zip` archive) entirely on your device and delivers imports only to the receiving workspace tab together with the source page URL and title. If delivery is unavailable, the batch is held in local IndexedDB. It is removed on successful delivery or dismissal. A pending batch expires 15 minutes after creation and is removed the next time it is read or pending batches are listed.
- **Cross-Page Basket:** Stored in `chrome.storage.session` and automatically cleared when the browser closes.
- **User Preferences & Bound Workspace Origins:** Stored locally in `chrome.storage.local` until you remove them in Settings or uninstall the Extension.

### 3. Permissions Usage

- **`activeTab` & `scripting`:** Inject the on-demand image scanner or area-capture cropper into the active page upon user action and register the same-origin workspace receiver bridge on user-bound Gleam Star domains.
- **`sidePanel`:** Provide Chrome's native right-hand Side Panel UI without obstructing the page.
- **`tabs`:** Locate and focus your open Gleam Star workspace tab for file delivery and refresh the Side Panel when switching tabs.
- **`storage`:** Persist local preferences, bound workspace origins, onboarding state, temporary area captures, and the session-scoped capture basket.
- **`contextMenus`:** Provide grouped right-click menu actions to send a single image to Gleam Star workflows or start area screenshot capture.
- **`offscreen`:** Perform local image transcoding, area-capture cropping, and long-image slicing in a sandboxed MV3 Offscreen Document.
- **`declarativeNetRequestWithHostAccess`:** Apply temporary, session-scoped `Referer` headers (`tabIds: [-1]`) strictly during user-triggered image downloads to satisfy CDN hotlink checks, removing rules immediately upon completion.
- **`host_permissions` & `optional_host_permissions`:** Enable seamless image extraction across supported e-commerce CDNs and allow optional user-approved access for cross-tab area capture, independent websites, or custom Gleam Star workspace domains.

### 4. Limited Use & Third-Party Disclosure

The Extension uses website content and source URLs to display previews, collect selected images and deliver them to the chosen workspace. The source site or image host receives image requests. The receiving workspace handles subsequent uploads or generation under its own privacy policy. The Extension does not sell user data or use it for advertising, credit assessment or lending. Its use of browser API data follows the Chrome Web Store's Limited Use requirements.

### 5. User Controls & Contact

You can manage or remove bound workspace domains at any time in the Extension Settings (`⚙`), or uninstall the Extension to permanently erase all local storage and IndexedDB data.

For privacy questions or support, please open an issue at:  
https://github.com/644866730/gleam-star-collector/issues
