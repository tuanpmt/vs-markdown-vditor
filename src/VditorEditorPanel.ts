import * as vscode from 'vscode';
import * as path from 'path';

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
      (message: { type: string; content?: string; text?: string; imageData?: string; fileName?: string }) => {
        switch (message.type) {
          case 'update':
            if (message.content !== undefined) {
              this._updateTextDocument(message.content);
            }
            break;
          case 'ready':
            this._sendContentToWebview();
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
          'fullwidth'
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
      }
    });

    initVditor('');
  </script>
</body>
</html>`;
  }

  public dispose() {
    VditorEditorPanel.currentPanel = undefined;

    this._panel.dispose();

    while (this._disposables.length) {
      const x = this._disposables.pop();
      if (x) {
        x.dispose();
      }
    }
  }
}

