import * as vscode from 'vscode';
import { VditorEditorPanel } from './VditorEditorPanel';

export function activate(context: vscode.ExtensionContext) {
  console.log('Markdown Vditor Editor is now active!');

  const editCommand = vscode.commands.registerCommand(
    'markdown-vditor.edit',
    () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage('No active editor found');
        return;
      }

      const document = editor.document;
      const fileName = document.fileName;
      const ext = fileName.toLowerCase();

      if (!ext.endsWith('.md') && !ext.endsWith('.mdx')) {
        vscode.window.showWarningMessage(
          'This command only works with .md or .mdx files'
        );
        return;
      }

      VditorEditorPanel.createOrShow(context.extensionUri, document);
    }
  );

  context.subscriptions.push(editCommand);
}

export function deactivate() {}
