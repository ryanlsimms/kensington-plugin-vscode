import * as vscode from 'vscode';
import { scanWithSources, localClassDisplayName } from './cssScanner';
import { CdnCssCache } from './cdnCssCache';

// Matches single-line: class: '<partial   or   class: ['foo', '<partial
const TRIGGER_PATTERN = /class\s*:\s*(?:['"`][^'"`]*|.*['"`][^'"`]*)$/;
// Matches multiline array: class: [\n  'foo',\n  '<partial
const MULTILINE_PATTERN = /class\s*:\s*\[[^\]]*['"`][^'"`]*$/;

export function createCompletionProvider(cdnCache: CdnCssCache): vscode.CompletionItemProvider {
    return {
        async provideCompletionItems(document, position) {
            const linePrefix = document.getText(
                new vscode.Range(new vscode.Position(position.line, 0), position)
            );

            let triggered = TRIGGER_PATTERN.test(linePrefix);
            if (!triggered) {
                const startLine = Math.max(0, position.line - 15);
                const context = document.getText(
                    new vscode.Range(new vscode.Position(startLine, 0), position)
                );
                triggered = MULTILINE_PATTERN.test(context);
            }
            if (!triggered) { return undefined; }

            const localSources = await scanWithSources();
            const cdnClasses = cdnCache.getClassNames();

            // Use a word range that includes hyphens so 'btn-p' → 'btn-primary' works correctly
            const wordRange = document.getWordRangeAtPosition(position, /[\w-]+/);

            const items: vscode.CompletionItem[] = [];

            for (const [name, uri] of localSources) {
                const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
                item.detail = localClassDisplayName(uri);
                item.sortText = '\x00' + name;
                if (wordRange) { item.range = wordRange; }
                items.push(item);
            }

            for (const name of cdnClasses) {
                if (!localSources.has(name)) {
                    const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
                    item.detail = 'CDN';
                    item.sortText = '\x01' + name;
                    if (wordRange) { item.range = wordRange; }
                    items.push(item);
                }
            }

            return items;
        }
    };
}
