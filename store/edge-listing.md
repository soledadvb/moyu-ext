# Edge 加载项商店提交材料

提交入口：Microsoft Partner Center → Microsoft Edge → 扩展 → 「创建新扩展」
https://partner.microsoft.com/dashboard/microsoftedge/overview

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

### 图片

| 项目 | 要求 | 状态 |
|---|---|---|
| 扩展徽标 | 1:1，建议 300×300 PNG | ⚠️ 仓库里最大只有 128×128，需要做一张 300×300 的 |
| 屏幕截图 | 1280×800 或 640×480，1–10 张 | ⚠️ 需要自己截：建议 ①ChatGPT 页面上正在阅读 ②弹窗界面 ③屏蔽规则设置 |
| 小型宣传图块 | 440×280（可选） | 可不做 |

截图里不要出现真实的小说正文（有版权），用公版文章或自己写的文字。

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
