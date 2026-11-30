# 隐私政策 / Privacy Policy

**生效日期 / Effective Date:** 2026-11-30  
**扩展名称 / Extension Name:** Gleam Star 电商采图助手 (Gleam Star Collector)  
**项目主页 / Project Home:** https://github.com/644866730/gleam-star-collector

> [中文版](#一中文隐私政策) | [English Version](#2-english-privacy-policy)

---

## 一、中文隐私政策

Gleam Star 电商采图助手（以下简称“本扩展”）非常重视您的隐私与数据安全。本隐私政策清晰说明本扩展在您浏览器中处理哪些信息、为何需要相应权限、以及您的控制权。

### 1. 核心隐私原则

- **零账号凭据访问**：本扩展**不申请 `cookies` 权限**，绝不读取、采集、存储或向任何服务器发送您在淘宝、天猫、1688、京东、拼多多、抖音商城、美团、小红书等第三方网站的账号密码、Cookie、支付信息或个人身份信息。
- **仅在用户主动操作时本地运行**：只有在您主动打开右侧 Side Panel 侧边栏、点击扫描/刷新/加载详情、点击导入按钮或右键菜单发送图片时，本扩展才会读取当前标签页中已加载的候选图片。
- **不收集任何统计或广告数据**：本扩展不包含任何第三方统计 SDK、广告追踪器或行为分析代码，不会将您的浏览历史上传至任何第三方服务器。
- **纯本地转码与同源投递**：所有图片下载、格式标准化（如 AVIF/动图转静态 PNG/JPG/WebP）、尺寸压缩及超长详情图切屏操作均在您本地浏览器内（OffscreenCanvas）完成，仅投递到您明确打开或绑定的 Gleam Star 工作台标签页。

### 2. 本地处理的数据类型与存储期限

| 数据类型 | 触发条件 | 处理与存储位置 | 保留期限 |
|---|---|---|---|
| 当前网页候选图片链接与尺寸 | 仅当用户打开侧边栏或点击「刷新 / 加载详情」 | 仅在当前标签页与侧边栏内存中临时展示，不上传第三方 | 关闭页面或切换标签页后即丢弃 |
| 可选的商品标题与卖点文本 | 仅在用户于设置中启用“同步填充商品标题与卖点”且主动导入主图/详情页/非实体套图时 | 随当次导入直接填充到您的工作台表单 | 不在本扩展中持久保存 |
| 用户勾选导入的图片文件 | 仅当用户主动点击「导入」或右键发送图片 | 在本地转码后通过同源 `window.postMessage` 直接传入您的工作台标签页；若工作台暂未登录或未打开，临时缓存在浏览器本地 IndexedDB（`gs_collector_pending_v1`）以便一键续传 | 续传成功或点击「丢弃」后立即删除；未处理批次 24 小时后自动清理 |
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
| `contextMenus` | 为网页图片添加右键菜单「发送图片到 Gleam Star 参考图」，实现单图秒传。 |
| `offscreen` | 使用 Chrome Manifest V3 Offscreen Document 在后台本地完成图片解码、AVIF/WebP 标准化转码与超长详情图按屏切分。 |
| `declarativeNetRequestWithHostAccess` | 仅在用户主动导入或加载受限预览图期间，为目标图片 CDN 添加临时会话级 `Referer` 请求头（`tabIds: [-1]`），导入结束后立即移除规则，以兼容电商图片防盗链机制。 |
| `host_permissions` | 覆盖常用国内电商及图片 CDN 域名、Gleam Star 主站/测试站/代理分站（`https://gleamstar.online` 与 `https://*.gleamstar.online`）及本地开发地址，实现工作台开箱自动连接并避免采图时反复弹窗询问授权。 |
| `optional_host_permissions` | 当您在未预置的独立站采图，或需要绑定您自己的线上/代理商 Gleam Star 工作台域名时，仅在您明确点击授权后临时/按需申请对应站点的主机权限。 |

### 4. 数据共享与披露

本扩展**不会**向任何第三方出售、出租、交换或共享您的任何数据。所选图片仅直接传输到您本人打开并明确绑定的 Gleam Star 工作台页面。

### 5. 您的控制权与数据清除

- 您可以随时在扩展设置（右上角 `⚙`）中查看并移除已绑定的工作台域名、关闭“同步填充商品标题与卖点”或“自动切回工作台”等选项。
- 您可以随时在浏览器扩展管理页禁用或卸载本扩展；卸载后，浏览器将自动彻底清除本扩展在 `chrome.storage` 和 IndexedDB 中保存的全部本地数据。

### 6. 政策更新与联系方式

如本扩展新增涉及数据处理的功能，我们将同步更新本隐私政策并在项目仓库中注明最新生效日期。如有任何隐私相关问题或建议，请通过 GitHub Issues 联系我们：  
https://github.com/644866730/gleam-star-collector/issues

---

## 2. English Privacy Policy

Gleam Star Collector ("the Extension") respects your privacy and is designed with strict local-first boundaries. This policy explains what data the Extension processes, how permissions are used, and how you control your data.

### 1. Core Privacy Commitments

- **No Access to Third-Party Credentials or Cookies:** The Extension **does not request the `cookies` permission**. It never reads, stores, or transmits passwords, session cookies, payment details, or personal account data from any third-party e-commerce or content website.
- **Strictly User-Initiated Processing:** The Extension only scans images on the active page when you explicitly open the Side Panel, trigger a refresh/auto-scroll, click import, or use the image context menu.
- **No Analytics, Telemetry, or Tracking:** The Extension contains zero third-party analytics SDKs, advertising trackers, or remote code execution. Your browsing history is never logged or transmitted to any external analytics server.
- **Local Image Normalization & Same-Origin Delivery:** Image downloading, static PNG/JPG/WebP conversion, resizing, and tall detail-image slicing happen entirely locally inside your browser using an MV3 Offscreen Document (`OffscreenCanvas`). Files are delivered only to the Gleam Star workspace tab you explicitly opened or bound.

### 2. Data Processed Locally & Retention

- **Candidate Image Metadata (in-memory only):** Image URLs, natural dimensions, and optional product title/highlights from the active tab are held transiently in memory for previewing and selection, and discarded when switching tabs or closing the panel.
- **Selected Images for Import:** Transferred directly via same-origin `window.postMessage` to your bound Gleam Star workspace tab. If your workspace is currently logged out or not open, selected files are temporarily cached in local browser IndexedDB (`gs_collector_pending_v1`) so you can resume after signing in; cached batches are deleted immediately upon delivery or dismissal and expire automatically after 24 hours.
- **Cross-Page Basket:** Stored in `chrome.storage.session` and automatically cleared when the browser closes.
- **User Preferences & Bound Workspace Origins:** Stored locally in `chrome.storage.local` until you remove them in Settings or uninstall the Extension.

### 3. Permissions Usage

- **`activeTab` & `scripting`:** Inject the on-demand image scanner into the active page upon user action and register the same-origin workspace receiver bridge on user-bound Gleam Star domains.
- **`sidePanel`:** Provide Chrome's native right-hand Side Panel UI without obstructing the page.
- **`tabs`:** Locate and focus your open Gleam Star workspace tab for file delivery and refresh the Side Panel when switching tabs.
- **`storage`:** Persist local preferences, bound workspace origins, onboarding state, and the session-scoped capture basket.
- **`contextMenus`:** Provide the right-click menu action to send a single image directly to Gleam Star.
- **`offscreen`:** Perform local image transcoding and long-image slicing in a sandboxed MV3 Offscreen Document.
- **`declarativeNetRequestWithHostAccess`:** Apply temporary, session-scoped `Referer` headers (`tabIds: [-1]`) strictly during user-triggered image downloads to satisfy CDN hotlink checks, removing rules immediately upon completion.
- **`host_permissions` & `optional_host_permissions`:** Enable seamless image extraction across supported e-commerce CDNs and allow optional user-approved access to custom independent sites or custom Gleam Star workspace domains.

### 4. Limited Use & Third-Party Disclosure

The use of information received from browser APIs strictly adheres to the **Chrome Web Store User Data Policy**, including the **Limited Use** requirements. The Extension does not sell, transfer, or share user data with any third parties, advertisers, or data brokers.

### 5. User Controls & Contact

You can manage or remove bound workspace domains at any time in the Extension Settings (`⚙`), or uninstall the Extension to permanently erase all local storage and IndexedDB data.

For privacy questions or support, please open an issue at:  
https://github.com/644866730/gleam-star-collector/issues
