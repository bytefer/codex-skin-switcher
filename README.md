# Codex Skin Switcher

[English](./README-EN.md)

> 为 Codex 桌面端管理沉浸式主题的跨平台工具。

Codex Skin Switcher 是一个基于 Tauri、React 与 Rust 构建的主题管理应用。它通过本机回环 CDP 将主题注入正在运行的 Codex 桌面端，提供主题安装、切换与卸载能力；不会修改官方应用安装包、`app.asar`、WindowsApps 或代码签名。

> 非 OpenAI 官方产品。Codex 及相关商标归其各自权利人所有。

![codex-thin-switcher](assets/codex-thin-switcher.webp)

**目前已 macOS 平台验证通过，内置主题截图均为真实截图，Windows 平台还在验证中**

## 功能

- macOS 与 Windows 双平台主题管理
- 内置主题库、主题预览与一键应用
- 沉浸式 Hero、背景图与人物卡的独立主题资产
- 主题的颜色、文案、安全区与焦点位置可通过 `theme.json` 配置
- 安装 / 重新连接 / 卸载 Dream Skin 引擎
- 使用 `127.0.0.1` 回环 CDP，不修改官方 Codex 二进制文件

## 内置主题

京都奶油苏打夜 / Kyoto Cream Soda Night
![kyoto-cream-soda-night](assets/kyoto-cream-soda-night.webp)

原宿蜜桃巡游 / Harajuku Peach Parade
![harajuku-peach-parade](assets/harajuku-peach-parade.webp)

莓糖星町 / Berry Star Candy Town
![berry-star-candy-town](assets/berry-star-candy-town.webp)

薄荷月海水族馆 / Mint Moon Jelly Aquarium
![mint-moon-jelly-aquarium](assets/mint-moon-jelly-aquarium.webp)

纸境夜航 / Paper Kite Atelier
![paper-kite-atelier](assets/paper-kite-atelier.webp)


macOS 与 Windows 分别使用各自的打包目录，但共用相同的主题定义与视觉资产：

- macOS：[`src-tauri/resources/skin-engine/macos/themes/`](./src-tauri/resources/skin-engine/macos/themes/)
- Windows：[`src-tauri/resources/skin-engine/windows/themes/`](./src-tauri/resources/skin-engine/windows/themes/)

## 快速开始

### 环境要求

- Node.js 与 pnpm
- Rust stable 工具链
- 对应平台的 Tauri 2 构建环境
- 已安装官方 Codex 桌面端

Windows 主题引擎会验证官方 Store 包，并要求 PATH 中的 Node.js 为 22 或更高版本。macOS 主题引擎使用 Codex.app 随附的受签名 Node.js 运行时。

### 开发运行

```bash
pnpm install
pnpm tauri dev
```

### 构建

```bash
# 前端生产构建
pnpm build

# 当前平台的 Tauri 构建
pnpm package:test

# macOS 专用构建
pnpm tauri:macos

# Windows 专用构建
pnpm tauri:windows
```

## 使用方式

1. 启动 Codex Skin Switcher。
2. 在主题库选择主题。
3. 首次使用时安装 Dream Skin 引擎。
4. Codex 处于运行状态时，点击“应用主题”。
5. 需要恢复官方界面时，在应用中卸载引擎并按提示重启 Codex。

要导入自定义主题，点击主题库中的“导入主题包”，选择 ZIP 文件。应用会安全解压、校验主题包并将其保存到本机主题库，然后尝试立即应用。

主题会保存在本机用户目录中：

| 平台 | 主题与引擎位置 |
| --- | --- |
| macOS | `~/Library/Application Support/CodexDreamSkinStudio/`、`~/.codex/codex-dream-skin-studio/` |
| Windows | `%LOCALAPPDATA%\CodexDreamSkin\` |

## 主题结构

每个主题至少包含以下文件：

```text
<theme-id>/
├── theme.json
├── hero.png
├── ambient-background.png
└── portrait-card.png
```

- `hero.png`：`1280 × 380` 的 Hero 横幅。
- `ambient-background.png`：`1672 × 941` 的全局环境背景。
- `portrait-card.png`：`1086 × 1448` 的人物卡。

`theme.json` 定义主题名称、文案、配色和 `presentation` 布局参数。可参考现有内置主题的配置。

将整个 `<theme-id>/` 目录压缩为 ZIP 即可导入；ZIP 中必须恰好包含一个 `theme.json`，并且主题资源必须位于该主题目录内。例如，可直接将 `src-tauri/resources/skin-engine/macos/themes/berry-star-candy-town/` 压缩后导入。

## 安全边界

- CDP 仅绑定到 `127.0.0.1`。
- 不修改 Codex 官方安装目录、应用签名或 `app.asar`。
- 不读取或改写 API Key、Base URL、模型供应商配置。
- 主题运行期间请勿在本机运行来源不明的程序。

## 致谢

本项目参考并基于 [Fei-Away/Codex-Dream-Skin](https://github.com/Fei-Away/Codex-Dream-Skin) 的主题化思路与相关代码进行二次开发，特别感谢原项目对 Codex 外部主题、本机 CDP 注入和跨平台脚本实践的贡献。

本项目是独立的二次开发实现，不代表上游项目或 OpenAI 的官方立场。若分发、修改或复用包含上游来源的代码，请保留必要的版权与许可声明，并遵守上游仓库的许可要求。

## 开源协议

本项目以 [MIT License](./LICENSE) 开源。上游来源的代码仍适用其原始版权与许可声明；再分发时请一并保留。

如基于本项目进行二次开发、发布或再分发，请保留本项目的 MIT 许可证、版权声明、项目来源链接及本 README 中的上游致谢说明。涉及上游来源代码时，也请同时保留其原始版权与许可信息。

## 贡献

欢迎通过 Issue 或 Pull Request 提交主题、兼容性修复和使用反馈。提交前请至少运行：

```bash
pnpm build
```

## 免责声明

本项目为非官方开源工具，按“现状”提供，不提供任何明示或暗示的担保。使用本项目即表示你理解并自行承担由主题注入、第三方软件更新、运行环境差异或素材使用带来的风险。请遵守 Codex 的适用条款，并自行确认主题图片、人物肖像、商标及其他素材的使用与再分发权利。项目作者与贡献者不对因使用本项目造成的任何直接或间接损失承担责任。

## QQ 群交流

欢迎加入 QQ 群交流使用心得、主题创作与兼容性问题。

![Codex Skin Switcher QQ Group](assets/qq-group.jpg)
