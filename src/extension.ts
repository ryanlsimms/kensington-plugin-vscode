import * as vscode from 'vscode';
import { CdnCssCache } from './cdnCssCache';
import { createCompletionProvider } from './completionProvider';
import { createDefinitionProvider } from './definitionProvider';
import { createReferenceProvider } from './referenceProvider';
import { DiagnosticsProvider } from './diagnosticsProvider';
import { invalidateLocalClassesCache } from './cssScanner';

const JS_TS = ['javascript', 'typescript'];
const SAVE_TRIGGER_EXTS = new Set(['html', 'htm', 'css', 'scss', 'less', 'js', 'ts', 'mjs', 'cjs']);

export function activate(context: vscode.ExtensionContext): void {
    const cdnCache = new CdnCssCache(context);
    const diagnostics = new DiagnosticsProvider(cdnCache, context);

    // Completion
    context.subscriptions.push(
        vscode.languages.registerCompletionItemProvider(
            JS_TS,
            createCompletionProvider(cdnCache),
            "'", '"', ' '
        )
    );

    // Go-to-definition and Find All References
    context.subscriptions.push(
        vscode.languages.registerDefinitionProvider(JS_TS, createDefinitionProvider(cdnCache)),
        vscode.languages.registerReferenceProvider(JS_TS, createReferenceProvider()),
        vscode.languages.registerReferenceProvider(['css', 'scss', 'less'], createReferenceProvider())
    );

    // Code actions (quick fixes on diagnostics)
    context.subscriptions.push(
        vscode.languages.registerCodeActionsProvider(JS_TS, {
            provideCodeActions(_doc, _range, ctx) {
                const actions: vscode.CodeAction[] = [];
                for (const diag of ctx.diagnostics) {
                    if (diag.source !== 'Kensington' || typeof diag.code !== 'string') { continue; }
                    const cls = diag.code;

                    const ignore = new vscode.CodeAction(
                        `Ignore class '${cls}'`,
                        vscode.CodeActionKind.QuickFix
                    );
                    ignore.command = { command: 'kensington.ignoreClass', title: ignore.title, arguments: [cls] };
                    ignore.diagnostics = [diag];

                    const disable = new vscode.CodeAction(
                        "Disable 'Unknown CSS class' diagnostic",
                        vscode.CodeActionKind.QuickFix
                    );
                    disable.command = { command: 'kensington.disableDiagnostics', title: disable.title };
                    disable.diagnostics = [diag];

                    actions.push(ignore, disable);
                }
                return actions;
            }
        })
    );

    // Commands
    context.subscriptions.push(
        vscode.commands.registerCommand('kensington.ignoreClass', async (className: string) => {
            const config = vscode.workspace.getConfiguration('kensington');
            const ignored = config.get<string[]>('ignoredClasses', []);
            if (!ignored.includes(className)) {
                await config.update('ignoredClasses', [...ignored, className], vscode.ConfigurationTarget.Workspace);
            }
        }),

        vscode.commands.registerCommand('kensington.disableDiagnostics', async () => {
            await vscode.workspace.getConfiguration('kensington')
                .update('enableDiagnostics', false, vscode.ConfigurationTarget.Workspace);
            const choice = await vscode.window.showInformationMessage(
                "'Unknown CSS class' diagnostic disabled",
                'Re-enable'
            );
            if (choice === 'Re-enable') {
                await vscode.workspace.getConfiguration('kensington')
                    .update('enableDiagnostics', true, vscode.ConfigurationTarget.Workspace);
            }
        }),

        vscode.commands.registerCommand('kensington.refreshCdnCache', () => {
            triggerRefresh(cdnCache, diagnostics);
        })
    );

    // Re-scan on file save
    context.subscriptions.push(
        vscode.workspace.onDidSaveTextDocument(doc => {
            const ext = doc.fileName.split('.').pop() ?? '';
            if (ext === 'css' || ext === 'scss' || ext === 'less') {
                invalidateLocalClassesCache();
            }
            if (SAVE_TRIGGER_EXTS.has(ext)) {
                triggerRefresh(cdnCache, diagnostics);
            }
        })
    );

    // Re-run diagnostics when settings change
    context.subscriptions.push(
        vscode.workspace.onDidChangeConfiguration(e => {
            if (e.affectsConfiguration('kensington')) {
                for (const doc of vscode.workspace.textDocuments) {
                    if (JS_TS.includes(doc.languageId)) { diagnostics.update(doc); }
                }
            }
        })
    );

    // Diagnostics on open/change/close
    context.subscriptions.push(
        vscode.workspace.onDidOpenTextDocument(doc => {
            if (JS_TS.includes(doc.languageId)) { diagnostics.update(doc); }
        }),
        vscode.workspace.onDidChangeTextDocument(e => {
            if (JS_TS.includes(e.document.languageId)) { diagnostics.update(e.document); }
        }),
        vscode.workspace.onDidCloseTextDocument(doc => diagnostics.clear(doc))
    );

    // Startup: CDN refresh + diagnose already-open files
    triggerRefresh(cdnCache, diagnostics);
    for (const doc of vscode.workspace.textDocuments) {
        if (JS_TS.includes(doc.languageId)) { diagnostics.update(doc); }
    }
}

let refreshing = false;
function triggerRefresh(cdnCache: CdnCssCache, diagnostics: DiagnosticsProvider): void {
    if (refreshing) { return; }
    refreshing = true;
    vscode.window.withProgress(
        { location: vscode.ProgressLocation.Window, title: 'Kensington: updating CDN styles' },
        async progress => {
            try {
                await cdnCache.refresh(progress);
                for (const doc of vscode.workspace.textDocuments) {
                    if (['javascript', 'typescript'].includes(doc.languageId)) {
                        diagnostics.update(doc);
                    }
                }
            } finally {
                refreshing = false;
            }
        }
    );
}

export function deactivate(): void {}
