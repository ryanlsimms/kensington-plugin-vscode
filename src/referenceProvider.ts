import * as vscode from 'vscode';
import { getClassNameAtOffset, allClassTokens, offsetToLineCol } from './classContext';

const SKIP_DIRS = '.git,.idea,node_modules,build,out,.gradle,.cache';

function getClassNameFromCss(document: vscode.TextDocument, position: vscode.Position): string | undefined {
    const wordRange = document.getWordRangeAtPosition(position, /[\w-]+/);
    if (!wordRange) return undefined;
    const dotStart = wordRange.start.translate(0, -1);
    if (dotStart.character < 0) return undefined;
    if (document.getText(new vscode.Range(dotStart, wordRange.start)) !== '.') return undefined;
    return document.getText(wordRange);
}

export function createReferenceProvider(): vscode.ReferenceProvider {
    return {
        async provideReferences(document, position) {
            const CSS_LANGS = new Set(['css', 'scss', 'less']);
            let className: string | undefined;
            if (CSS_LANGS.has(document.languageId)) {
                className = getClassNameFromCss(document, position);
            } else {
                const text = document.getText();
                const offset = document.offsetAt(position);
                className = getClassNameAtOffset(text, offset);
            }
            if (!className) return undefined;

            const files = await vscode.workspace.findFiles(
                '**/*.{js,ts,mjs,cjs}',
                `**/{${SKIP_DIRS}}/**`
            );

            const locations: vscode.Location[] = [];
            for (const uri of files) {
                locations.push(...await findUsagesInFile(uri, className));
            }
            return locations;
        }
    };
}

async function findUsagesInFile(uri: vscode.Uri, className: string): Promise<vscode.Location[]> {
    const locations: vscode.Location[] = [];
    try {
        const raw = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
        for (const token of allClassTokens(raw)) {
            if (token.text !== className) continue;
            const start = offsetToLineCol(raw, token.offset);
            const end = offsetToLineCol(raw, token.offset + token.text.length);
            locations.push(new vscode.Location(
                uri,
                new vscode.Range(
                    new vscode.Position(start.line, start.character),
                    new vscode.Position(end.line, end.character)
                )
            ));
        }
    } catch { /* ignore unreadable files */ }
    return locations;
}
