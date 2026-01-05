import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import * as puppeteer from 'puppeteer';

interface PdfOptions {
  title?: string;
  theme?: 'light' | 'dark';
  pageSize?: string;
  margins?: { top: string; right: string; bottom: string; left: string };
  fontsEmbedded?: boolean;
}

export class VditorEditorPanel {
  public static currentPanel: VditorEditorPanel | undefined;
  public static readonly viewType = 'vditorEditor';

  private readonly _panel: vscode.WebviewPanel;
  private readonly _extensionUri: vscode.Uri;
  private _document: vscode.TextDocument;
  private _disposables: vscode.Disposable[] = [];
  private _isUpdatingFromWebview = false;
  private _isUpdatingFromEditor = false;
  private _isFullscreen = true;

  public static createOrShow(
    extensionUri: vscode.Uri,
    document: vscode.TextDocument
  ) {
    // Default to full screen (One), not split (Beside)
    const column = vscode.ViewColumn.One;

    if (VditorEditorPanel.currentPanel) {
      VditorEditorPanel.currentPanel._panel.reveal(column);
      VditorEditorPanel.currentPanel._updateDocument(document);
      return;
    }

    // Get the directory containing the markdown file for local image support
    const documentDir = vscode.Uri.file(path.dirname(document.fileName));

    const panel = vscode.window.createWebviewPanel(
      VditorEditorPanel.viewType,
      `Vditor: ${path.basename(document.fileName)}`,
      column,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(extensionUri, 'media'),
          vscode.Uri.joinPath(extensionUri, 'node_modules', 'vditor'),
          documentDir,
        ],
      }
    );

    VditorEditorPanel.currentPanel = new VditorEditorPanel(
      panel,
      extensionUri,
      document
    );
  }

  private constructor(
    panel: vscode.WebviewPanel,
    extensionUri: vscode.Uri,
    document: vscode.TextDocument
  ) {
    this._panel = panel;
    this._extensionUri = extensionUri;
    this._document = document;

    this._update();

    this._panel.onDidDispose(() => this.dispose(), null, this._disposables);

    this._panel.webview.onDidReceiveMessage(
      (message: { type: string; content?: string; text?: string; imageData?: string; fileName?: string; html?: string; options?: PdfOptions; value?: boolean }) => {
        switch (message.type) {
          case 'update':
            if (message.content !== undefined) {
              this._updateTextDocument(message.content);
            }
            break;
          case 'ready':
            this._sendContentToWebview();
            this._sendAutoOpenSetting();
            break;
          case 'save':
            this._saveDocument();
            break;
          case 'toggleFullscreen':
            this._toggleFullscreen();
            break;
          case 'copy':
            if (message.text) {
              vscode.env.clipboard.writeText(message.text);
            }
            break;
          case 'paste':
            this._handlePaste();
            break;
          case 'saveImage':
            if (message.imageData && message.fileName) {
              this._handleSaveImage(message.imageData, message.fileName);
            }
            break;
          case 'exportPdf':
            if (message.html) {
              this._handleExportPdf(message.html, message.options || {});
            }
            break;
          case 'setAutoOpen':
            this._setAutoOpenSetting(message.value === true);
            break;
        }
      },
      null,
      this._disposables
    );

    vscode.workspace.onDidChangeTextDocument(
      (e: vscode.TextDocumentChangeEvent) => {
        if (
          e.document.uri.toString() === this._document.uri.toString() &&
          !this._isUpdatingFromWebview
        ) {
          this._isUpdatingFromEditor = true;
          this._sendContentToWebview();
          setTimeout(() => {
            this._isUpdatingFromEditor = false;
          }, 100);
        }
      },
      null,
      this._disposables
    );
  }

  private _updateDocument(document: vscode.TextDocument) {
    this._document = document;
    this._panel.title = `Vditor: ${path.basename(document.fileName)}`;
    this._sendContentToWebview();
  }

  private _sendContentToWebview() {
    const content = this._document.getText();
    this._panel.webview.postMessage({
      type: 'setContent',
      content: content,
    });
  }

  private async _updateTextDocument(content: string) {
    if (this._isUpdatingFromEditor) {
      return;
    }

    this._isUpdatingFromWebview = true;

    const edit = new vscode.WorkspaceEdit();
    edit.replace(
      this._document.uri,
      new vscode.Range(0, 0, this._document.lineCount, 0),
      content
    );
    await vscode.workspace.applyEdit(edit);

    setTimeout(() => {
      this._isUpdatingFromWebview = false;
    }, 100);
  }

  private async _saveDocument() {
    await this._document.save();
  }

  private _toggleFullscreen() {
    this._isFullscreen = !this._isFullscreen;
    const column = this._isFullscreen
      ? vscode.ViewColumn.One
      : vscode.ViewColumn.Beside;
    this._panel.reveal(column);
  }

  private _sendAutoOpenSetting() {
    const config = vscode.workspace.getConfiguration('markdownVditor');
    const autoOpen = config.get<boolean>('autoOpenWithEditor', false);
    this._panel.webview.postMessage({
      type: 'autoOpenSetting',
      value: autoOpen,
    });
  }

  private async _setAutoOpenSetting(value: boolean) {
    const config = vscode.workspace.getConfiguration('markdownVditor');
    await config.update('autoOpenWithEditor', value, vscode.ConfigurationTarget.Global);
    // Send updated value back to webview
    this._panel.webview.postMessage({
      type: 'autoOpenSetting',
      value: value,
    });
  }

  private async _handlePaste() {
    const text = await vscode.env.clipboard.readText();
    this._panel.webview.postMessage({ type: 'pasteText', text });
  }

  private async _handleSaveImage(base64Data: string, _suggestedName: string) {
    const documentDir = path.dirname(this._document.fileName);

    // Generate unique filename with timestamp
    const timestamp = Date.now();
    const random = Math.random().toString(36).substring(2, 8);
    const extension = this._getImageExtension(base64Data);
    const fileName = `image-${timestamp}-${random}.${extension}`;
    const filePath = path.join(documentDir, fileName);

    try {
      // Remove data URL prefix and convert to buffer
      const base64Content = base64Data.replace(/^data:image\/[^;]+;base64,/, '');
      const buffer = Buffer.from(base64Content, 'base64');

      // Save file
      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(filePath),
        buffer
      );

      // Send relative path back to webview
      this._panel.webview.postMessage({
        type: 'imageSaved',
        path: `./${fileName}`
      });
    } catch (error) {
      vscode.window.showErrorMessage(`Failed to save image: ${error}`);
      this._panel.webview.postMessage({
        type: 'imageSaveError',
        error: String(error)
      });
    }
  }

  private _getImageExtension(base64Data: string): string {
    const match = base64Data.match(/^data:image\/([^;]+);base64,/);
    if (match) {
      const mimeType = match[1];
      switch (mimeType) {
        case 'jpeg': return 'jpg';
        case 'png': return 'png';
        case 'gif': return 'gif';
        case 'webp': return 'webp';
        case 'svg+xml': return 'svg';
        default: return mimeType;
      }
    }
    return 'png';
  }

  // PDF Export Methods

  private _getMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    const mimeTypes: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp',
      '.ico': 'image/x-icon'
    };
    return mimeTypes[ext] || 'image/png';
  }

  private async _getImageAsBase64(src: string, documentDir: string): Promise<string | null> {
    try {
      let buffer: Buffer;
      let mimeType: string;

      if (src.startsWith('http://') || src.startsWith('https://')) {
        const response = await fetch(src);
        if (!response.ok) return null;

        const arrayBuffer = await response.arrayBuffer();
        buffer = Buffer.from(arrayBuffer);
        mimeType = response.headers.get('content-type') || 'image/png';
      } else {
        const cleanSrc = src.replace(/^\.\//, '');
        const imagePath = src.startsWith('/')
          ? src
          : path.resolve(documentDir, cleanSrc);

        if (!fs.existsSync(imagePath)) return null;

        buffer = fs.readFileSync(imagePath);
        mimeType = this._getMimeType(imagePath);
      }

      const base64 = buffer.toString('base64');
      return `data:${mimeType};base64,${base64}`;
    } catch (error) {
      console.warn(`Failed to load image: ${src}`, error);
      return null;
    }
  }

  private async _convertImagesToBase64(html: string, documentDir: string): Promise<string> {
    const imgRegex = /<img([^>]*?)src=["'](?!data:)([^"']+)["']([^>]*)>/gi;
    const matches = [...html.matchAll(imgRegex)];
    let result = html;

    for (const match of matches) {
      const [fullMatch, before, src, after] = match;
      try {
        const base64 = await this._getImageAsBase64(src, documentDir);
        if (base64) {
          const newTag = `<img${before}src="${base64}"${after}>`;
          result = result.replace(fullMatch, newTag);
        }
      } catch (error) {
        console.warn(`Failed to convert image: ${src}`, error);
      }
    }

    return result;
  }

  private async _convertBgSvgsToBase64(html: string, documentDir: string): Promise<string> {
    const bgRegex = /url\(["']?(?!data:)([^"')]+\.svg)["']?\)/gi;
    const matches = [...html.matchAll(bgRegex)];
    let result = html;

    for (const match of matches) {
      const [fullMatch, src] = match;
      try {
        const base64 = await this._getImageAsBase64(src, documentDir);
        if (base64) {
          result = result.replace(fullMatch, `url("${base64}")`);
        }
      } catch (error) {
        console.warn(`Failed to convert SVG: ${src}`, error);
      }
    }

    return result;
  }

  private _processInlineSvgs(html: string): string {
    return html.replace(
      /<svg(?![^>]*xmlns)/gi,
      '<svg xmlns="http://www.w3.org/2000/svg"'
    );
  }

  private _processHeadingsForBookmarks(html: string): string {
    const headingRegex = /<(h[1-6])([^>]*)>([^<]*)<\/h[1-6]>/gi;
    let index = 0;

    return html.replace(headingRegex, (match, tag, attrs, text) => {
      if (/id=["'][^"']+["']/.test(attrs)) {
        return match;
      }

      const id = text
        .toLowerCase()
        .replace(/[^\w\s-]/g, '')
        .replace(/\s+/g, '-')
        .substring(0, 50) || `heading-${index++}`;

      return `<${tag}${attrs} id="${id}">${text}</${tag}>`;
    });
  }

  private async _getLocalFontCSS(): Promise<string> {
    const fontsDir = path.join(this._extensionUri.fsPath, 'media', 'fonts');

    const fontFiles = [
      { file: 'nunito-sans-vietnamese-400.woff2', weight: 400, range: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303,U+0309,U+0323,U+1EA0-1EF9,U+20AB' },
      { file: 'nunito-sans-vietnamese-600.woff2', weight: 600, range: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303,U+0309,U+0323,U+1EA0-1EF9,U+20AB' },
      { file: 'nunito-sans-vietnamese-700.woff2', weight: 700, range: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303,U+0309,U+0323,U+1EA0-1EF9,U+20AB' },
      { file: 'nunito-sans-latin-400.woff2', weight: 400 },
      { file: 'nunito-sans-latin-600.woff2', weight: 600 },
      { file: 'nunito-sans-latin-700.woff2', weight: 700 },
    ];

    let css = '';
    for (const font of fontFiles) {
      const fontPath = path.join(fontsDir, font.file);
      if (fs.existsSync(fontPath)) {
        const buffer = fs.readFileSync(fontPath);
        const base64 = buffer.toString('base64');
        css += `@font-face {
  font-family: 'Nunito Sans';
  font-style: normal;
  font-weight: ${font.weight};
  font-display: swap;
  src: url('data:font/woff2;base64,${base64}') format('woff2');${font.range ? `\n  unicode-range: ${font.range};` : ''}
}\n`;
      }
    }

    css += `
body, .vditor-reset, .vditor-reset * {
  font-family: 'Nunito Sans', sans-serif !important;
}
pre, code, .vditor-reset pre, .vditor-reset code {
  font-family: 'Fira Code', monospace !important;
}

/* Print CSS - prevent images and SVGs from being split across pages */
@media print {
  img, svg, figure, .vditor-reset img, .vditor-reset svg, .vditor-reset figure {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
    max-height: 90vh !important;
    object-fit: contain !important;
  }

  pre, blockquote, table, .vditor-reset pre, .vditor-reset blockquote, .vditor-reset table {
    page-break-inside: avoid !important;
    break-inside: avoid !important;
  }

  h1, h2, h3, h4, h5, h6 {
    page-break-after: avoid !important;
    break-after: avoid !important;
  }

  p {
    orphans: 3;
    widows: 3;
  }
}`;

    return css;
  }

  private _buildPdfHtml(content: string): string {
    return content;
  }

  private async _handleExportPdf(html: string, options: PdfOptions) {
    const documentDir = path.dirname(this._document.fileName);
    const baseName = path.basename(this._document.fileName, '.md');
    const pdfPath = path.join(documentDir, `${baseName}.pdf`);

    try {
      let processedHtml = html;

      // Convert images to base64 (Vditor may have relative paths)
      processedHtml = await this._convertImagesToBase64(processedHtml, documentDir);

      // Build full HTML document
      const fullHtml = this._buildPdfHtml(processedHtml);

      // Launch Puppeteer
      const browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage'
        ]
      });

      const page = await browser.newPage();

      // High DPI for quality SVGs
      await page.setViewport({
        width: 1200,
        height: 800,
        deviceScaleFactor: 2
      });

      // Set content - all resources are base64 embedded
      await page.setContent(fullHtml, {
        waitUntil: ['load', 'networkidle0']
      });

      // Inject Nunito Sans font from local files
      const fontCSS = await this._getLocalFontCSS();
      await page.addStyleTag({ content: fontCSS });

      // Wait for fonts to load
      await page.evaluate(() => document.fonts.ready);

      // Generate PDF
      await page.pdf({
        path: pdfPath,
        format: (options.pageSize as puppeteer.PaperFormat) || 'A4',
        printBackground: true,
        displayHeaderFooter: true,
        headerTemplate: '<div></div>',
        footerTemplate: `
          <div style="width: 100%; font-size: 9px; padding: 10px 20px; text-align: center; color: #888;">
            <span class="pageNumber"></span> / <span class="totalPages"></span>
          </div>
        `,
        margin: options.margins || {
          top: '60px',
          right: '40px',
          bottom: '60px',
          left: '40px'
        },
        tagged: true,
        outline: true
      });

      await browser.close();

      vscode.window.showInformationMessage(`PDF exported: ${baseName}.pdf`);

      this._panel.webview.postMessage({
        type: 'pdfExported',
        path: pdfPath
      });

    } catch (error) {
      vscode.window.showErrorMessage(`Failed to export PDF: ${error}`);
      this._panel.webview.postMessage({
        type: 'pdfExportError',
        error: String(error)
      });
    }
  }

  private _update() {
    const webview = this._panel.webview;
    this._panel.webview.html = this._getHtmlForWebview(webview);
  }

  private _getHtmlForWebview(webview: vscode.Webview) {
    // CDN path should NOT include /dist - Vditor adds it automatically
    const vditorCdnUri = webview.asWebviewUri(
      vscode.Uri.joinPath(
        this._extensionUri,
        'node_modules',
        'vditor'
      )
    );

    // Document directory URI for local image loading
    const documentDir = path.dirname(this._document.fileName);
    const documentDirUri = webview.asWebviewUri(vscode.Uri.file(documentDir));

    const vditorCssUri = `${vditorCdnUri}/dist/index.css`;
    const vditorJsUri = `${vditorCdnUri}/dist/index.min.js`;
    const vditorIconsUri = `${vditorCdnUri}/dist/js/icons/ant.js`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'unsafe-inline' 'unsafe-eval'; img-src ${webview.cspSource} https: http: data: blob: vscode-resource: vscode-webview:; font-src ${webview.cspSource} https: data:; worker-src ${webview.cspSource} blob:; connect-src ${webview.cspSource} https:;">
  <link href="${vditorCssUri}" rel="stylesheet">
  <title>Vditor Editor</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      height: 100%;
      overflow: hidden;
    }
    #vditor {
      height: 100%;
      width: 100%;
    }
    .vditor {
      border: none !important;
      height: 100% !important;
    }
    .vditor-content {
      height: calc(100% - 35px) !important;
      overflow: auto !important;
    }
    .vditor-ir {
      height: 100% !important;
      overflow: auto !important;
    }
    .vditor-sv {
      height: 100% !important;
    }
    .vditor-wysiwyg {
      height: 100% !important;
      overflow: auto !important;
    }
  </style>
</head>
<body>
  <div id="vditor"></div>
  <script src="${vditorIconsUri}"></script>
  <script src="${vditorJsUri}"></script>
  <script>
    const vscode = acquireVsCodeApi();
    const VDITOR_CDN = '${vditorCdnUri}';
    const DOCUMENT_DIR = '${documentDirUri}';
    let vditor = null;
    let isReceivingContent = false;
    let debounceTimer = null;
    let lastValue = '';
    let autoOpenEnabled = false;
    // Load saved theme from state, default to system preference
    const savedState = vscode.getState() || {};
    let isDarkTheme = savedState.isDarkTheme !== undefined
      ? savedState.isDarkTheme
      : window.matchMedia('(prefers-color-scheme: dark)').matches;

    // SVG icons for sun and moon
    const sunIcon = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M2 12h3M19 12h3M4.93 19.07l2.12-2.12M16.95 7.05l2.12-2.12" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    const moonIcon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

    // Handle Cmd+S to save
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        syncContent();
        vscode.postMessage({ type: 'save' });
      }
    });

    function syncContent() {
      if (!vditor || isReceivingContent) return;
      const value = vditor.getValue();
      if (value !== lastValue) {
        lastValue = value;
        vscode.postMessage({
          type: 'update',
          content: value
        });
      }
    }

    function applyTheme(dark) {
      if (!vditor) return;
      isDarkTheme = dark;
      const theme = dark ? 'dark' : 'classic';
      const codeTheme = dark ? 'github-dark' : 'github';
      vditor.setTheme(theme, dark ? 'dark' : 'light', codeTheme);
      updateThemeButtonIcon();
      // Save theme preference
      vscode.setState({ ...vscode.getState(), isDarkTheme: dark });
    }

    function updateThemeButtonIcon() {
      const btn = document.querySelector('[data-type="theme-toggle"]');
      if (!btn) return;
      btn.innerHTML = isDarkTheme ? sunIcon : moonIcon;
    }

    function toggleTheme() {
      applyTheme(!isDarkTheme);
    }

    function updateAutoOpenIcon() {
      const btn = document.querySelector('[data-type="auto-open-toggle"]');
      if (!btn) return;
      const checkIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" stroke="currentColor" stroke-width="1"><rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor"/><path d="M9 12l2 2 4-4" stroke="white" stroke-width="2.5" fill="none"/></svg>';
      const uncheckIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg>';
      const icon = autoOpenEnabled ? checkIcon : uncheckIcon;
      btn.innerHTML = '<span style="display:flex;align-items:center;gap:6px;white-space:nowrap;">' + icon + '<span>Auto Open with Vditor</span></span>';
    }

    function initVditor(content) {
      vditor = new Vditor('vditor', {
        mode: 'ir',
        value: content || '',
        height: '100%',
        width: '100%',
        cdn: VDITOR_CDN,
        lang: 'en_US',
        icon: 'ant',
        font: {
          content: 'Nunito Sans',
          code: 'Fira Code'
        },
        cache: {
          enable: false
        },
        toolbarConfig: {
          pin: true
        },
        toolbar: [
          'headings',
          'bold',
          'italic',
          'strike',
          '|',
          'line',
          'quote',
          'list',
          'ordered-list',
          'check',
          '|',
          'code',
          'inline-code',
          'link',
          'image',
          'table',
          '|',
          'undo',
          'redo',
          '|',
          {
            name: 'split-view',
            tip: 'Toggle Split View',
            icon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M3 3h18a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v3h18V5H3zm0 5v9h8v-9H3zm10 0v9h8v-9h-8z"/></svg>',
            click: () => { vscode.postMessage({ type: 'toggleFullscreen' }); }
          },
          {
            name: 'outline',
            tip: 'Toggle Outline',
            icon: '<svg><use xlink:href="#vditor-icon-list"></use></svg>',
            click: () => {
              if (vditor) {
                const outlineEl = document.querySelector('.vditor-outline');
                const isVisible = outlineEl && outlineEl.style.display !== 'none';
                vditor.outline.toggle(vditor, !isVisible, false);
              }
            }
          },
          {
            name: 'theme-toggle',
            tip: 'Toggle Light/Dark Theme',
            icon: '<svg><use xlink:href="#vditor-icon-theme"></use></svg>',
            click: () => { toggleTheme(); }
          },
          'fullwidth',
          {
            name: 'export-pdf',
            tip: 'Export PDF',
            icon: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-8.5 7.5c0 .83-.67 1.5-1.5 1.5H9v2H7.5V7H10c.83 0 1.5.67 1.5 1.5v1zm5 2c0 .83-.67 1.5-1.5 1.5h-2.5V7H15c.83 0 1.5.67 1.5 1.5v3zm4-3H19v1h1.5V11H19v2h-1.5V7h3v1.5zM9 9.5h1v-1H9v1zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm10 5.5h1v-3h-1v3z"/></svg>',
            click: async () => {
              if (vditor) {
                try {
                  // Use new Vditor API with rendered SVGs and embedded fonts
                  const html = await vditor.getRenderedHTMLWithFonts();
                  vscode.postMessage({
                    type: 'exportPdf',
                    html: html,
                    options: {
                      title: document.title || 'Document',
                      theme: isDarkTheme ? 'dark' : 'light',
                      fontsEmbedded: true
                    }
                  });
                } catch (error) {
                  console.error('Failed to get rendered HTML:', error);
                }
              }
            }
          },
          {
            name: 'more',
            toolbar: [
              'mermaid-config',
              {
                name: 'auto-open-toggle',
                tipPosition: 'n',
                tip: 'Toggle auto open markdown files with Vditor',
                icon: '<span style="display:flex;align-items:center;gap:6px;white-space:nowrap;"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/></svg><span>Auto Open with Vditor</span></span>',
                click: () => {
                  autoOpenEnabled = !autoOpenEnabled;
                  vscode.postMessage({ type: 'setAutoOpen', value: autoOpenEnabled });
                  updateAutoOpenIcon();
                }
              }
            ]
          }
        ],
        preview: {
          markdown: {
            toc: true,
            mark: true,
            footnotes: true,
            autoSpace: true
          },
          math: {
            engine: 'KaTeX'
          }
        },
        outline: {
          enable: true,
          position: 'right'
        },
        clipboard: {
          onCopy: (text) => vscode.postMessage({ type: 'copy', text }),
          onCut: (text) => vscode.postMessage({ type: 'copy', text }),
          onPaste: (callback) => {
            window.__pasteCallback = callback;
            vscode.postMessage({ type: 'paste' });
          },
          onSave: () => vscode.postMessage({ type: 'save' }),
          onImagePaste: (imageBlob, callback) => {
            // Store callback for async response
            window.__imagePasteCallback = callback;

            // Convert blob to base64 and send to extension
            const reader = new FileReader();
            reader.onloadend = () => {
              const base64Data = reader.result;
              vscode.postMessage({
                type: 'saveImage',
                imageData: base64Data,
                fileName: 'pasted-image.png'
              });
            };
            reader.readAsDataURL(imageBlob);
          }
        },
        imagePathTransformer: (src) => {
          // Skip if already absolute URL or data URI
          if (src.startsWith('http://') || src.startsWith('https://') || src.startsWith('data:')) {
            return src;
          }
          // Convert relative path to webview URI
          // Remove leading ./ if present
          const cleanSrc = src.replace(/^\\.\\//, '');
          return DOCUMENT_DIR + '/' + cleanSrc;
        },
        input: (value) => {
          if (isReceivingContent) return;
          lastValue = value;

          if (debounceTimer) {
            clearTimeout(debounceTimer);
          }

          debounceTimer = setTimeout(() => {
            vscode.postMessage({
              type: 'update',
              content: value
            });
          }, 300);
        },
        blur: (value) => {
          // Sync on blur to catch code block changes
          syncContent();
        },
        after: () => {
          vscode.postMessage({ type: 'ready' });
          lastValue = vditor.getValue();

          // Apply saved theme (or system default)
          applyTheme(isDarkTheme);

          // Watch for changes in code blocks (Monaco editor)
          const observer = new MutationObserver(() => {
            if (debounceTimer) {
              clearTimeout(debounceTimer);
            }
            debounceTimer = setTimeout(() => {
              syncContent();
            }, 500);
          });

          observer.observe(document.getElementById('vditor'), {
            childList: true,
            subtree: true,
            characterData: true
          });
        }
      });
    }

    window.addEventListener('message', (event) => {
      const message = event.data;
      switch (message.type) {
        case 'setContent':
          isReceivingContent = true;
          lastValue = message.content;
          if (vditor) {
            const currentValue = vditor.getValue();
            if (currentValue !== message.content) {
              vditor.setValue(message.content, true);
            }
          } else {
            initVditor(message.content);
          }
          setTimeout(() => {
            isReceivingContent = false;
          }, 100);
          break;
        case 'pasteText':
          if (window.__pasteCallback) {
            window.__pasteCallback(message.text);
            window.__pasteCallback = null;
          }
          break;
        case 'imageSaved':
          if (window.__imagePasteCallback) {
            window.__imagePasteCallback(message.path);
            window.__imagePasteCallback = null;
          }
          break;
        case 'imageSaveError':
          console.error('Failed to save image:', message.error);
          window.__imagePasteCallback = null;
          break;
        case 'pdfExported':
          console.log('PDF exported to:', message.path);
          break;
        case 'pdfExportError':
          console.error('PDF export failed:', message.error);
          break;
        case 'autoOpenSetting':
          autoOpenEnabled = message.value === true;
          updateAutoOpenIcon();
          break;
      }
    });

    initVditor('');
  </script>
</body>
</html>`;
  }

  public dispose() {
    VditorEditorPanel.currentPanel = undefined;

    // If auto-open is enabled, close the text editor as well
    const config = vscode.workspace.getConfiguration('markdownVditor');
    const autoOpen = config.get<boolean>('autoOpenWithEditor', false);

    if (autoOpen) {
      const documentUri = this._document.uri;
      // Find and close text editors showing this document
      vscode.window.tabGroups.all.forEach(tabGroup => {
        tabGroup.tabs.forEach(tab => {
          if (tab.input instanceof vscode.TabInputText) {
            if (tab.input.uri.toString() === documentUri.toString()) {
              vscode.window.tabGroups.close(tab);
            }
          }
        });
      });
    }

    this._panel.dispose();

    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) {
        x.dispose();
      }
    }
  }
}

