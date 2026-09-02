# RemindMe

Remember what every paper in your Zotero library is about — without opening it.  
不用点开条目，就能想起 Zotero 里每一篇文献讲了什么。

Hover over an item and a small card shows your notes on that paper in three tabs: **Brief**, **Novelty** and **Limitation**. Write them yourself, or let AI draft them from the abstract and the PDF.  
鼠标悬停在文献上，弹出一张小卡片，分三个标签页显示你对这篇论文的笔记：**简述**、**创新点**、**局限性**。可以自己写，也可以让 AI 根据摘要和 PDF 起草。

![Hover card showing the Brief tab for "Attention is All you Need"](docs/hover-card.png)

Requires Zotero 7 or later.  
需要 Zotero 7 及以上版本。

## Why / 为什么

A library of a few hundred papers quickly turns into a list of titles you half-remember. Abstracts are too long to skim, and your real takeaway — what was new, what was weak — usually lives in your head or in scattered notes.  
文献库攒到几百篇后，很快就变成一堆似曾相识的标题。摘要太长扫不过来，而你真正的收获——哪里新、哪里弱——往往只在脑子里或散落在各处的笔记里。

RemindMe keeps a one-glance summary attached to each item, right where you browse.  
RemindMe 把一眼能看完的总结挂在每个条目上，就在你浏览列表的地方。

## How it works / 怎么用

**Hover.** Rest the pointer on an item for half a second and the card appears. Move away and it disappears.  
**悬停。** 鼠标在文献上停半秒，卡片出现；移开就消失。

**Write.** Double-click the text on the card to edit it in place. Brief is one sentence; Novelty and Limitation are one point per line. Enter adds a line, Ctrl+Enter or clicking outside saves, Esc discards.  
**书写。** 双击卡片上的文字就地编辑。简述是一句话；创新点和局限性一行一条。回车换行，Ctrl+Enter 或点击框外保存，Esc 放弃。

**Generate.** Click "Generate Brief" (or Novelty / Limitation) to have AI draft the current tab, or "Generate all" for all three at once. The draft appears below your notes; "Append" adds it to them, "Clear" throws it away.  
**生成。** 点"生成 简述"（或创新点 / 局限性）让 AI 起草当前标签页，或点"全部生成"一次生成三项。草稿显示在你的笔记下方，"追加"并入笔记，"清除"丢弃。

**Rephrase.** Click "Rephrase" to have AI tidy up what you wrote — tighter wording, one clean point per line — and "Replace" if you like the result.  
**润色。** 点"AI 润色"让 AI 整理你写的内容——更精炼、一行一条——满意就"替换"。

**Batch.** Select many items, right-click, "Generate for selected items". Only empty tabs are filled; anything you already wrote is left alone.  
**批量。** 多选条目，右键，"为选中条目生成"。只填空缺的标签页，已有内容一律不动。

The Brief also shows up as a "RemindMe" row in the item pane on the right, where you can edit it too.  
简述同时会出现在右侧条目信息面板的 "RemindMe" 行里，也可以在那里编辑。

## Setup / 设置

1. Download `remind-me.xpi` from the [latest release](https://github.com/BeichenZhao/zotero-remind-me/releases/latest).  
   从[最新 Release](https://github.com/BeichenZhao/zotero-remind-me/releases/latest) 下载 `remind-me.xpi`。
2. In Zotero: Tools → Plugins → gear icon → Install Plugin From File.  
   在 Zotero 中：工具 → 插件 → 齿轮 → Install Plugin From File。
3. Settings → RemindMe: pick a provider, paste your API key, click "Test connection".  
   设置 → RemindMe：选择服务商，填入 API Key，点"测试连接"。

Supported providers: Claude, OpenAI, DeepSeek, Kimi, Qwen, local Ollama, and any OpenAI-compatible endpoint. Picking one fills in its default address and model; both can be changed.  
支持的服务商：Claude、OpenAI、DeepSeek、Kimi、通义千问、本地 Ollama，以及任意 OpenAI 兼容接口。选择后自动填入默认地址和模型，都可以改。

Other settings: output language (10 languages), extra instructions for the AI, and whether to read the full PDF text when generating (on by default — more accurate, but slower and uses more tokens).  
其他设置：输出语言（10 种）、给 AI 的附加要求、生成时是否读取 PDF 全文（默认开——更准，但更慢、更费 token）。

## Your data / 你的数据

Notes are saved in the item's **Extra** field, one line per value. They sync with your Zotero account, show up on all your devices, and stay even if you uninstall the plugin. The plugin never touches anything else in Extra.  
笔记保存在条目的 **Extra** 字段里，每项一行。随 Zotero 账号同步，所有设备都能看到，卸载插件也不会丢。插件不会碰 Extra 里的其他内容。

Your API key is stored only in Zotero's local settings on this computer. It is not synced, and nothing is sent anywhere except to the provider you chose.  
API Key 只保存在本机 Zotero 的设置里，不会同步，也不会发送给你所选服务商以外的任何地方。

## Development / 开发

Built with TypeScript on [zotero-plugin-template](https://github.com/windingwind/zotero-plugin-template). `npm install`, then `npm start` to run with hot reload or `npm run build` to produce the XPI. Issues and pull requests are welcome.  
基于 [zotero-plugin-template](https://github.com/windingwind/zotero-plugin-template) 用 TypeScript 编写。`npm install` 后，`npm start` 热重载运行，`npm run build` 生成 XPI。欢迎提 issue 和 PR。
