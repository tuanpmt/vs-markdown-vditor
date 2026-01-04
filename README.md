# Markdown Vditor Editor

A powerful Markdown editor extension for VS Code using [Vditor](https://github.com/Vanessa219/vditor) with Instant Render mode.

## Features

- **Instant Render Mode**: Real-time Markdown rendering as you type (similar to Typora)
- **Two-way Sync**: Bidirectional synchronization between Vditor and VS Code editor
- **File Support**: `.md`, `.mdx`
- **Full Toolbar**: Headings, formatting, lists, code blocks, tables, and more

## Usage

### Opening Vditor Editor

Three ways to open the Vditor editor:

1. **Tab Button**: When viewing a `.md` or `.mdx` file, click the edit button (pencil icon) on the tab bar
2. **Keyboard Shortcut**:
   - Mac: `Cmd + Shift + E`
   - Windows/Linux: `Ctrl + Shift + E`
3. **Command Palette**: `Cmd/Ctrl + Shift + P` → type `Markdown Vditor Edit`

### Edit Modes

Vditor supports 3 edit modes, switchable via the `edit-mode` button on the toolbar:

| Mode | Description |
|------|-------------|
| **IR (Instant Render)** | Default. Real-time Markdown rendering as you type |
| **WYSIWYG** | What You See Is What You Get - no visible syntax |
| **SV (Split View)** | Split screen: editor on left, preview on right |

## Development

### Requirements

- Node.js >= 18
- VS Code >= 1.85.0

### Install Dependencies

```bash
npm install
```

### Build

```bash
npm run build
```

### Watch Mode

```bash
npm run watch
```

### Debug/Test Extension

1. Open project in VS Code/Cursor
2. Press `F5` to launch Extension Development Host
3. In the new window, open a `.md` file
4. Click the edit button on the tab or use the shortcut

## Project Structure

```
vs-markdown-vditor/
├── src/
│   ├── extension.ts         # Entry point, register commands
│   └── VditorEditorPanel.ts # Webview panel containing Vditor
├── dist/                    # Build output
├── .vscode/
│   ├── launch.json          # Debug configuration
│   └── tasks.json           # Build tasks
├── package.json             # Extension manifest
├── tsconfig.json            # TypeScript config
└── esbuild.config.js        # Bundler config
```

## Toolbar

Available tools on the toolbar:

| Group | Tools |
|-------|-------|
| Text | Headings, Bold, Italic, Strikethrough |
| Block | Line, Quote, Code block |
| List | Unordered, Ordered, Checkbox |
| Insert | Inline code, Link, Table |
| History | Undo, Redo |
| View | Edit mode, Outline, Fullscreen |

## Vditor Features

This extension uses Vditor with the following features:

- CommonMark & GFM compliant
- Syntax highlighting for code blocks
- Math formulas (KaTeX)
- Table of Contents (TOC)
- Footnotes
- Task lists
- Auto space between CJK and Latin characters

## License

MIT License - see [LICENSE](LICENSE) file for details.

This extension uses [Vditor](https://github.com/Vanessa219/vditor) which is also licensed under MIT.
