# Study AI Assistant

适用于 Obsidian 桌面端和 iPad 的 AI 悬浮球插件。支持在笔记留白处展开聊天面板，将文字和页面截图发送给 OpenAI 兼容的视觉模型，并渲染 Markdown、图片和公式回答。

## 功能

- 悬浮球可用手指、Apple Pencil 或鼠标拖动，松手后吸附左右边缘。
- 面板按悬浮球位置在对应侧打开，并随文档留白、侧栏和可视视口调整。
- 一键截取当前可见页面；框选截图支持移动、拉伸、取消和确定。
- 截图发送前可预览和删除，只有点击发送后才上传。
- 支持 OpenAI 兼容 `chat/completions` 接口，自定义 Base URL、模型 ID 和 API Key。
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
2. 填写 OpenAI 兼容 Base URL、支持图片输入的模型 ID 和你的 API Key。
3. 点击“保存 Key”，关闭设置弹框。
4. 输入问题，或先截取页面，再点击发送。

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
