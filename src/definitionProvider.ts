import * as vscode from 'vscode';
import { getClassTokenAtOffset } from './classContext';
import { findClassDefinitionLocation, findClassDefinitionInFile } from './cssScanner';
import { CdnCssCache } from './cdnCssCache';

export function createDefinitionProvider(cdnCache: CdnCssCache): vscode.DefinitionProvider {
    return {
        async provideDefinition(document, position) {
            const text = document.getText();
            const offset = document.offsetAt(position);
            const token = getClassTokenAtOffset(text, offset);
            if (!token) return undefined;

            const target = (await findClassDefinitionLocation(token.text))
                ?? (cdnCache.getClassFile(token.text)
                    ? await findClassDefinitionInFile(cdnCache.getClassFile(token.text)!, token.text)
                    : undefined);
            if (!target) return undefined;

            // Return LocationLink so VS Code highlights the whole class token (including
            // hyphens) instead of splitting on its default word boundaries.
            const originSelectionRange = new vscode.Range(
                document.positionAt(token.offset),
                document.positionAt(token.offset + token.text.length)
            );
            const link: vscode.LocationLink = {
                originSelectionRange,
                targetUri: target.uri,
                targetRange: target.range,
                targetSelectionRange: target.range,
            };
            return [link];
        }
    };
}
