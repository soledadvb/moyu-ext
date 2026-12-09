# Edge 加载项商店提交材料

第一次使用要先注册 Edge 开发者账号（免费），没注册时打开控制台会被跳转到别的页面：
- 注册 / 登录入口：https://partner.microsoft.com/dashboard/microsoftedge/public/login
- 直接进注册表单：https://partner.microsoft.com/en-US/dashboard/Registration/AccountInfo?accountProgram=MSEdgeAddons
- 官方说明：https://learn.microsoft.com/microsoft-edge/extensions/publish/create-dev-account

注册完成后：Partner Center → Microsoft Edge → 概述 → 「创建新扩展」

## 1. 程序包

上传 `dist/moyu-ext-<版本>.zip`（manifest.json 在压缩包根目录）。

## 2. 可用性

- 可见性：公开（Public）
- 市场：建议先选「中国」及其他中文地区；文案只有中文

## 3. 属性

- 类别：**生产力工具（Productivity）**
- 隐私政策：需要，填 https://github.com/soledadvb/moyu-ext/blob/main/PRIVACY.md
- 网站：https://github.com/soledadvb/moyu-ext
- 支持联系方式：https://github.com/soledadvb/moyu-ext/issues
- 成人内容：否

## 4. 商店页（语言：中文（简体））

### 名称

摸鱼输入框

### 简短描述

在 AI 对话网站的输入框里读网页正文，外观和真输入框一样，按 Esc 立即隐藏。

### 描述

在 ChatGPT、Claude、DeepSeek、Kimi、豆包等 AI 对话网站上，把你想读的网页正文（文章、小说等）显示在输入框的位置，字体、颜色、边框和光标都和原输入框一致，看起来就像在给 AI 写一段很长的提问。

主要功能：
• 三种打开方式：粘贴网址、读取已打开的标签页、从最近阅读接着读
• 键盘阅读：↑↓ 滚行，PgUp/PgDn 翻屏，←→ 上一章 / 下一章
• 当前阅读面板：拖动进度条跳转，从目录里选章节直接打开
• 自动接下一章：后台提前加载下一章，读到底直接接上
• 屏蔽规则：去掉「请收藏本站」之类的广告行，支持正则
• 老板键：按 Esc 立即隐藏，真输入框里的内容不受影响
• 自动识别 GBK / GB2312 / GB18030 编码的中文网站
• 记录阅读进度，可设置显示行数
• 其他网站自动寻找页面上的主要输入框

快捷键：Alt+Shift+M 打开 / 关闭，Alt+Shift+O 打开弹窗。

隐私：没有服务器，不收集任何数据。最近阅读和设置只保存在你的浏览器本地。

### 搜索词（最多 7 个）

阅读器、小说、摸鱼、老板键、AI 输入框、正文提取、阅读模式

### 图片（都在 store/images/ 里）

| 商店栏目 | 文件 | 尺寸 |
|---|---|---|
| Extension logo（必填） | `logo-300.png` | 300×300 |
| Small promotional tile | `promo-small-440x280.png` | 440×280 |
| Screenshot/s | `screenshot-1-reading.png`、`screenshot-2-popup.png`、`screenshot-3-block-rules.png` | 1280×800 |
| Large promotional tile | `promo-large-1400x560.png` | 1400×560 |

截图是在本地模拟的 AI 对话页面上实际运行扩展截的，正文是自写的短篇，不涉及版权内容。

## 5. 给审核人员的说明（Notes for certification）

```
测试步骤：
1. 打开 https://chatgpt.com （或 https://chat.deepseek.com ），停在对话页面。
2. 点扩展图标，在输入框里粘贴任意文章网址（例如 https://en.wikipedia.org/wiki/Web_browser ），回车。
3. 页面输入框位置会显示文章正文。用 ↑↓ 滚动，按 Esc 隐藏，按 Alt+Shift+M 再次显示。

权限说明：
- <all_urls>：用户要读的网页可能来自任何网站；只在用户主动操作时抓取。
- scripting / tabs：在当前页面显示阅读框；列出并读取用户选择的标签页。
- storage / unlimitedStorage：本地保存最近阅读和设置，长篇正文可能超过默认上限。
扩展没有服务器，不收集、不上传任何数据。
```

## 6. Privacy 页（英文填写）

### Single purpose description

```
Lets the user read the main text of a web page (an article or novel chapter) inside the message box area of an AI chat website such as ChatGPT, Claude or DeepSeek. The reading box copies the look of the original input box, is scrolled with the keyboard, and can be hidden instantly with Esc. All features serve this one purpose: fetching a page the user chooses, extracting its readable text, and displaying it in that box.
```

### storage justification

```
Saves the user's recently read pages (URL, title, extracted text and reading position) and settings (number of visible lines, text filter rules) locally, so the user can resume reading where they left off. Nothing is sent to any server.
```

### unlimitedStorage justification

```
The extension keeps the extracted text of up to 20 recently read pages locally so they can be reopened without fetching again. Long articles and novel chapters can exceed the default 10 MB storage limit, which would cause reading progress to fail to save. The data stays on the user's device.
```

### scripting justification

```
Used only after a user action (keyboard shortcut or clicking in the popup) to (1) inject the reading box into the current tab, and (2) read the page HTML of an already-open tab that the user explicitly selects in the popup, so its text can be displayed.
```

### tabs justification

```
Lists the user's open tabs (title and URL) in the popup so the user can pick one to read, and identifies the active tab to show the reading box in. Tab information is not stored or transmitted.
```

### Host permission justification（<all_urls>）

```
The page the user wants to read can be on any website, so the extension must be able to fetch it when the user pastes a URL or moves to the next/previous chapter, including the user's login cookies for pages that require sign-in. The reading box also needs to work on any AI chat website the user is on. Requests go directly from the browser to the target site, only in response to user actions; no data is collected or sent to the developer or any third party.
```

### Remote code

选 **No**（所有代码都在安装包里，不加载远程脚本）。

### Data usage

所有「收集的数据类型」都**不勾选**；三条承诺（不出售给第三方、不用于无关用途、不用于判断信用 / 贷款）**都勾选**。
