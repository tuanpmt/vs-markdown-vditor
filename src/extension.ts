import * as vscode from 'vscode';
import { VditorEditorPanel } from './VditorEditorPanel';

function isMarkdownFile(fileName: string): boolean {
  const ext = fileName.toLowerCase();
  return ext.endsWith('.md') || ext.endsWith('.mdx');
}

function getAutoOpenSetting(): boolean {
  const config = vscode.workspace.getConfiguration('markdownVditor');
  return config.get<boolean>('autoOpenWithEditor', false);
}

async function setAutoOpenSetting(value: boolean): Promise<void> {
  const config = vscode.workspace.getConfiguration('markdownVditor');
  await config.update('autoOpenWithEditor', value, vscode.ConfigurationTarget.Global);
}

function updateAutoOpenContext(): void {
  const isEnabled = getAutoOpenSetting();
  vscode.commands.executeCommand('setContext', 'markdownVditor.autoOpenEnabled', isEnabled);
}

export function activate(context: vscode.ExtensionContext) {
  console.log('Markdown Vditor Editor is now active!');

  // Initialize context for menu checkmark
  updateAutoOpenContext();

  const editCommand = vscode.commands.registerCommand(
    'markdown-vditor.edit',
    () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage('No active editor found');
        return;
      }

      const document = editor.document;

      if (!isMarkdownFile(document.fileName)) {
        vscode.window.showWarningMessage(
          'This command only works with .md or .mdx files'
        );
        return;
      }

      VditorEditorPanel.createOrShow(context.extensionUri, document);
    }
  );

  // Toggle auto-open setting command
  const toggleAutoOpenCommand = vscode.commands.registerCommand(
    'markdown-vditor.toggleAutoOpen',
    async () => {
      const currentValue = getAutoOpenSetting();
      await setAutoOpenSetting(!currentValue);
      updateAutoOpenContext();

      const status = !currentValue ? 'enabled' : 'disabled';
      vscode.window.showInformationMessage(`Auto Open with Vditor: ${status}`);
    }
  );

  // Listen for configuration changes to update context
  const configChangeListener = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('markdownVditor.autoOpenWithEditor')) {
      updateAutoOpenContext();
    }
  });

  // Track documents that are being auto-opened to prevent loops
  const autoOpenedDocs = new Set<string>();

  // Listen for text editor changes to auto-open Vditor when a markdown file is opened
  const editorChangeListener = vscode.window.onDidChangeActiveTextEditor(
    async (editor) => {
      if (!editor) {
        return;
      }

      const document = editor.document;
      const fileName = document.fileName;

      // Skip if not a markdown file
      if (!isMarkdownFile(fileName)) {
        return;
      }

      // Skip if auto-open is disabled
      if (!getAutoOpenSetting()) {
        return;
      }

      // Skip if this document was already auto-opened
      if (autoOpenedDocs.has(fileName)) {
        return;
      }

      // Mark as auto-opened to prevent loops
      autoOpenedDocs.add(fileName);

      // Small delay to ensure the editor is fully loaded
      setTimeout(() => {
        VditorEditorPanel.createOrShow(context.extensionUri, document);
        // Clean up after a delay
        setTimeout(() => {
          autoOpenedDocs.delete(fileName);
        }, 5000);
      }, 100);
    }
  );

  context.subscriptions.push(
    editCommand,
    toggleAutoOpenCommand,
    configChangeListener,
    editorChangeListener
  );
}

export function deactivate() {}
