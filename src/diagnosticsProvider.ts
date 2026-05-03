import * as vscode from 'vscode';
import { scanLocalClasses } from './cssScanner';
import { CdnCssCache } from './cdnCssCache';

// Matches: class: 'foo bar' or class: "foo bar"
const CLASS_STRING_RE = /class\s*:\s*(['"])([^'"]*)\1/g;
// Matches the array form: class: ['foo', 'bar']
const CLASS_ARRAY_RE = /class\s*:\s*\[([^\]]*)\]/g;
// Matches individual quoted strings within an array
const QUOTED_STRING_RE = /(['"])([^'"]*)\1/g;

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

        const [localClasses] = await Promise.all([scanLocalClasses()]);
        const known = new Set([...localClasses, ...this.cdnCache.getClassNames()]);
        const ignored = new Set(config.get<string[]>('ignoredClasses', []));

        const text = document.getText();
        const diagnostics: vscode.Diagnostic[] = [];

        for (const match of text.matchAll(CLASS_STRING_RE)) {
            const valueStart = match.index! + match[0].indexOf(match[1]) + 1;
            for (const token of tokenize(match[2])) {
                if (!known.has(token.text) && !ignored.has(token.text)) {
                    diagnostics.push(makeDiagnostic(document, valueStart + token.offset, token.text));
                }
            }
        }

        for (const arrayMatch of text.matchAll(CLASS_ARRAY_RE)) {
            const arrayStart = arrayMatch.index! + arrayMatch[0].indexOf('[') + 1;
            for (const strMatch of arrayMatch[1].matchAll(QUOTED_STRING_RE)) {
                const valueStart = arrayStart + strMatch.index! + 1;
                for (const token of tokenize(strMatch[2])) {
                    if (!known.has(token.text) && !ignored.has(token.text)) {
                        diagnostics.push(makeDiagnostic(document, valueStart + token.offset, token.text));
                    }
                }
            }
        }

        this.collection.set(document.uri, diagnostics);
    }

    clear(document: vscode.TextDocument): void {
        this.collection.delete(document.uri);
    }
}

function makeDiagnostic(document: vscode.TextDocument, offset: number, className: string): vscode.Diagnostic {
    const start = document.positionAt(offset);
    const end = document.positionAt(offset + className.length);
    const diag = new vscode.Diagnostic(
        new vscode.Range(start, end),
        `Unknown CSS class '${className}'`,
        vscode.DiagnosticSeverity.Warning
    );
    diag.code = className;
    diag.source = 'Kensington';
    return diag;
}

interface Token { text: string; offset: number; }

function tokenize(value: string): Token[] {
    const tokens: Token[] = [];
    let i = 0;
    while (i < value.length) {
        while (i < value.length && value[i] === ' ') { i++; }
        if (i >= value.length) { break; }
        const start = i;
        while (i < value.length && value[i] !== ' ') { i++; }
        if (i > start) { tokens.push({ text: value.slice(start, i), offset: start }); }
    }
    return tokens;
}
