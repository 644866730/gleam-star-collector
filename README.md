# Gleam Star 电商采图助手（Browser Extension MV3）

[![Manifest V3](https://img.shields.io/badge/Chrome%20%2F%20Edge-Manifest%20V3-2563eb)](./manifest.json)
[![Privacy First](https://img.shields.io/badge/Privacy-No%20Cookies%20Permission-16a34a)](./PRIVACY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-slate)](./LICENSE)

基于浏览器原生右侧 **Side Panel（侧边栏）** 的高清参考图采集助手。全程复用你自己的浏览器登录态，在 **淘宝 / 天猫、1688、京东、拼多多、抖音商城、美团 / 大众点评、小红书、快手商城、得物、唯品会、苏宁易购、闲鱼、微店、有赞、饿了么** 以及 Amazon、Pinterest 和各类独立站中筛选高清图，本地转码后一键导入到 **Gleam Star** 工作台。

> **隐私边界**：本扩展**不申请 `cookies` 权限**，绝不读取或上传任何第三方账号密码与 Cookie；所有图片下载、格式转码与长图切屏均在本地浏览器内完成。详见 [隐私政策 / Privacy Policy](./PRIVACY.md)。

---

## 一、支持导入的功能

- **普通图片生成**（生图参考图）
- **爆款图复刻**（爆款参考图 / 商品原图）
- **商品主图**（风格参考图 / 商品原图）
- **商品详情页**（设计参考图 / 商品原图）
- **非实体套图**（风格参考图 / 样张图）
- **服饰穿戴**（模特图 / 服装图）

---

## 二、核心亮点

1. **右侧原生 Side Panel，不遮挡网页**：边逛商品页边选图；遇到平台登录弹窗或滑块验证时直接在左侧网页完成，点「刷新」即可继续。
2. **主流国内平台深度适配与高清原图还原**：自动识别主图 / SKU / 详情图并智能去重过滤头像图标，自动将缩略图 URL 还原为高清原图（带签名链接保护与失败自动回退）。
3. **详情图自动滚屏懒加载**：点「加载详情」自动平滑滚屏触发商品详情长图加载，实时增量展示。
4. **跨页面「采图篮」**：可跨淘宝、1688、小红书、抖音商城等多个商品页挑选素材并调整顺序，最后一次性打包导入（保留各图原站 `Referer` 防盗链规则）。
5. **超长详情图自动按屏拆图**：勾选超长详情图后，可一键按屏拆分为多张独立单屏高清图直接导入，无需手工裁剪。
6. **右键单图秒传 & 智能避开本站**：在任意网页图片上右键即可发送单张参考图；切回 Gleam Star 工作台时自动停止采图，避免误采自己生成的作品。
7. **未登录本地暂存续传**：即使工作台尚未登录或暂未打开，所选图片会先暂存于本地 IndexedDB，登录后一键「继续导入」。

---

## 三、安装方法

### 方式 1：从浏览器商店安装（发布后推荐）
- Chrome 网上应用店 / Microsoft Edge 加载项商店搜索 **「Gleam Star 电商采图助手」** 安装即可。

### 方式 2：开发者模式加载（本地开发 / 离线包试用）
1. 下载最新源码或 Release 包，在仓库根目录执行构建：
   ```bash
   npm install
   npm run build
   ```
   构建完成后会生成 `dist/` 目录。
2. 在浏览器地址栏打开扩展管理页：
   - **Chrome**：`chrome://extensions/`
   - **Edge**：`edge://extensions/`
3. 开启右上角 **「开发人员模式」**。
4. 点击 **「加载解压缩的扩展」**，选择本项目的 `dist/` 目录。
5. （可选）点击浏览器工具栏扩展图标，将「Gleam Star 电商采图助手」固定到工具栏。

---

## 四、使用教程

### 1. 自动连接工作台（开箱即用）
- **主站、测试站与所有代理分站均已内置自动绑定**，安装后打开即可自动识别连接，无需手动配置：
  - 主站：`https://gleamstar.online`
  - 测试站：`https://test.gleamstar.online`
  - 全部代理分站：`https://*.gleamstar.online`（含 `*.agents.gleamstar.online`、`*.agents-test.gleamstar.online` 等各级代理子域名）
  - 本地开发：`http://localhost` / `http://127.0.0.1`
- 如未来需要连接其他独立自定义域名：打开对应工作台页面 → 点扩展图标 → 点顶栏 **「绑定此站」**（或在右上角 `⚙` 设置中输入网址点「绑定」）即可永久连接。

### 2. 三步完成采图与导入
1. **选择导入目标**：在侧边栏顶部 **「导入到」** 选择目标功能（如 **普通图片生成** 或 **爆款图复刻 / 商品主图 / 详情页 / 非实体 / 服饰穿戴**），电商模式下按需切换「参考图 / 商品原图」。
2. **浏览并勾选图片**：切换到任意支持平台的商品或笔记页，侧边栏会自动扫图；直接点击图片卡片勾选。若详情图还没显示，点击 **「加载详情」** 自动滚动抓取。
3. **一键导入或加入采图篮**：点击底部蓝色按钮直接传回 Gleam Star 工作台；如果想跨多个页面凑图，先点击 **「+ 采图篮」** 暂存，挑完后切到「采图篮」标签一次性导入。

> 首次使用也可随时点击侧边栏右上角 **`?`** 图标查看内置快速教程。

### 3. 从工作台链接面板反向唤起
在 Gleam Star 电商功能的 **「从链接导入参考图」** 面板粘贴商品链接后，已安装本扩展时会出现 **「浏览器打开采图」** 按钮：点击后自动在新标签页打开商品页并拉出右侧 Side Panel，勾选后直接回传回原工作台标签页。

---

## 五、本地开发、测试与打包上架

本仓库既可以**独立克隆运行**，也可以作为主站仓库的 **Git Submodule** 协同开发。

```bash
# 安装构建依赖（仅 esbuild）
npm install

# 运行单元测试（平台识别、高清图升级、协议与隐私边界断言）
npm test

# 开发构建到 dist/
npm run build

# 压缩构建并生成可直接上传 Chrome Web Store / Edge Add-ons 的 ZIP 包
npm run build:zip
```

如需在打包时预置正式主站或代理商域名（多个域名用英文逗号分隔，支持通配子域名）：

```bash
EXTENSION_SITE_ORIGINS="https://your-site.com/*,https://*.your-agent-domain.com/*" npm run build:zip
```

构建产物位于：
- `dist/`：解压缩扩展目录（可直接用于浏览器「加载已解压的扩展程序」）
- `dist-package/gleam-star-collector-v<version>.zip`：标准 ZIP 商店上传包

---

## 六、发布到 Chrome 插件市场与合规文档

- **隐私政策（可直接作为商店隐私政策网址）**：[PRIVACY.md](./PRIVACY.md)
- **Chrome Web Store / Edge Add-ons 上架清单与审核填表模板**：[docs/CHROME_WEB_STORE.md](./docs/CHROME_WEB_STORE.md)
- **问题反馈**：[GitHub Issues](https://github.com/644866730/gleam-star-collector/issues)
