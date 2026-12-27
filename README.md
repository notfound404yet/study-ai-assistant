# Study AI Assistant

适用于 Obsidian 桌面端和 iPad 的 AI 悬浮球插件。支持在笔记留白处展开聊天面板，将文字和页面截图发送给 OpenAI 兼容的视觉模型，并渲染 Markdown、图片和公式回答。

## 功能

- 悬浮球可用手指、Apple Pencil 或鼠标拖动，松手后吸附左右边缘。
- 面板按悬浮球位置在对应侧打开，并随文档留白、侧栏和可视视口调整。
- 一键截取当前可见页面；框选截图支持移动、拉伸、取消和确定。
- 截图发送前可预览和删除，只有点击发送后才上传。
- 普通使用只需依次选择「厂商 → 模型 → API Key」：内置 OpenAI、Kimi（月之暗面）、DeepSeek（深度求索）三家厂商预设，自动填入接口地址和默认模型。
- 模型列表标注「支持截图」或「仅文字」；仅文字模型（如 DeepSeek V4 Pro）带截图发送时会在发请求前被阻止并提示，纯文字聊天仍可使用。
- 需要代理、自建接口或特殊模型时，可在「高级设置」中修改 Base URL、模型 ID 和允许不安全 HTTP；自定义接口和自定义模型保持原有兼容行为。
- API Key 存入系统 `secretStorage`，设置弹框只显示掩码，不写入 `data.json` 或笔记。
- 回答通过 Obsidian `MarkdownRenderer` 渲染，支持图片与 `$...$`、`$$...$$` 公式。

## 安装

要求 Obsidian **1.11.4 或更高版本**。

1. 下载 Release 中的 `study-ai-assistant.zip`。
2. 解压后，把 `study-ai-assistant` 文件夹放到 `<vault>/.obsidian/plugins/`。
3. 确认文件夹内直接包含 `manifest.json`、`main.js`、`styles.css`。
4. 重载 Obsidian，在“设置 → 第三方插件”中启用 **Study AI Assistant**。

也可以手动下载 Release 中的三个同名文件，放入上述目录。

## 使用

1. 点击悬浮球打开面板，再点击齿轮进入设置。
2. 在「快速设置」中选择服务商（OpenAI / Kimi / DeepSeek），选择模型（列表会标注「支持截图」或「仅文字」），粘贴你的 API Key 并点击“保存 Key”。
3. 关闭设置弹框。
4. 输入问题，或先截取页面，再点击发送。

从 0.1.0 升级时，已有设置会按原先的 Base URL 自动识别厂商，已填写的自定义模型会保留为当前自定义项，无需重新填写。

### 厂商与模型预设

| 厂商 | Base URL | 模型 | 截图 |
| --- | --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | `gpt-5.4-mini`（默认）、`gpt-5.4`、`gpt-5.2` | 支持截图 |
| Kimi（月之暗面） | `https://api.moonshot.cn/v1` | `kimi-k3.1-pro`（默认）、`kimi-k3.1-pro-highspeed`、`kimi-k3` | 支持截图 |
| DeepSeek（深度求索） | `https://api.deepseek.com` | `deepseek-flash`（默认）、`deepseek-v4-pro` | `deepseek-flash` 支持截图；`deepseek-v4-pro` 仅文字 |

### 高级设置

在设置弹框中点击「高级设置（Base URL / 模型 ID / 允许不安全 HTTP）」可打开备用配置弹框：

- **Base URL**：留空恢复 OpenAI 默认地址；填回预设厂商地址会自动识别厂商，其他地址会标记为自定义接口。
- **模型 ID**：手动指定任意模型。自定义接口或不在预设列表中的模型插件不会校验是否支持截图，请自行确认模型兼容性。
- **允许不安全 HTTP**：仅在连接本机或可信局域网的明文 HTTP 接口时开启。

插件不会自动请求模型列表，也不会产生额外计费请求。

## 截图边界

“全屏截图”指当前 Obsidian 可见视口的 `html2canvas` 页面渲染图，不是 iPad 系统原生截屏，也不是整篇长文。插件会尝试保留视频当前帧和 Canvas；跨域图片、受保护视频及浏览器无法读取的图层可能显示占位框并给出提示。

## 隐私

文字和截图只在点击发送后传给你配置的服务商。会话默认仅保存在内存中。API Key 不随 vault 同步，也不会包含在发布包中。不要在 Issues 中粘贴真实 Key。

## 开发与验证

```bash
npm install
npm run build
npm test
npm run check
```

`main.js` 是可直接安装的构建产物；修改 `src/` 后需重新构建。

## 许可证

原创代码采用 [MIT](LICENSE)。第三方归属见 [NOTICE.md](NOTICE.md) 和 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
