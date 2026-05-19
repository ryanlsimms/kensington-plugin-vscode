import * as vscode from 'vscode';
import { scanLocalClasses } from './cssScanner';
import { CdnCssCache } from './cdnCssCache';
import { allClassTokens, offsetToLineCol } from './classContext';

export class DiagnosticsProvider {
    private readonly collection = vscode.languages.createDiagnosticCollection('kensington');

    constructor(private readonly cdnCache: CdnCssCache, context: vscode.ExtensionContext) {
        context.subscriptions.push(this.collection);
    }

    async update(document: vscode.TextDocument): Promise<void> {
        const config = vscode.workspace.getConfiguration('kensington');
        if (!config.get<boolean>('enableDiagnostics', true)) {
            this.collection.delete(document.uri);
            return;
        }

        const localClasses = await scanLocalClasses();
        const known = new Set([...localClasses, ...this.cdnCache.getClassNames()]);
        const ignored = new Set(config.get<string[]>('ignoredClasses', []));

        const text = document.getText();
        const diagnostics: vscode.Diagnostic[] = [];

        for (const { text: cls, offset } of allClassTokens(text)) {
            if (known.has(cls) || ignored.has(cls)) continue;
            const start = offsetToLineCol(text, offset);
            const end = offsetToLineCol(text, offset + cls.length);
            const diag = new vscode.Diagnostic(
                new vscode.Range(
                    new vscode.Position(start.line, start.character),
                    new vscode.Position(end.line, end.character)
                ),
                `Unknown CSS class '${cls}'`,
                vscode.DiagnosticSeverity.Warning
            );
            diag.code = cls;
            diag.source = 'Kensington';
            diagnostics.push(diag);
        }

        this.collection.set(document.uri, diagnostics);
    }

    clear(document: vscode.TextDocument): void {
        this.collection.delete(document.uri);
    }
}
