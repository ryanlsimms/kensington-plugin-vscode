import * as vscode from 'vscode';
import { scanLocalClasses } from './cssScanner';
import { CdnCssCache } from './cdnCssCache';

// Matches: class: '<partial   or   class: ['foo', '<partial
const TRIGGER_PATTERN = /class\s*:\s*(?:['"`][^'"`]*|.*['"`][^'"`]*)$/;

export function createCompletionProvider(cdnCache: CdnCssCache): vscode.CompletionItemProvider {
    return {
        async provideCompletionItems(document, position) {
            const linePrefix = document.getText(
                new vscode.Range(new vscode.Position(position.line, 0), position)
            );
            if (!TRIGGER_PATTERN.test(linePrefix)) { return undefined; }

            const localClasses = await scanLocalClasses();
            const allClasses = new Set([...localClasses, ...cdnCache.getClassNames()]);

            // Use a word range that includes hyphens so 'btn-p' → 'btn-primary' works correctly
            const wordRange = document.getWordRangeAtPosition(position, /[\w-]+/);

            return Array.from(allClasses).map(name => {
                const item = new vscode.CompletionItem(name, vscode.CompletionItemKind.Value);
                if (wordRange) { item.range = wordRange; }
                return item;
            });
        }
    };
}
