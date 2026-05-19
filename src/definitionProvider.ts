import * as vscode from 'vscode';
import { getClassNameAtOffset } from './classContext';
import { findClassDefinitionLocation } from './cssScanner';

export function createDefinitionProvider(): vscode.DefinitionProvider {
    return {
        async provideDefinition(document, position) {
            const text = document.getText();
            const offset = document.offsetAt(position);
            const className = getClassNameAtOffset(text, offset);
            if (!className) return undefined;
            return findClassDefinitionLocation(className);
        }
    };
}
