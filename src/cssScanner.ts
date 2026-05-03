import * as vscode from 'vscode';

const CLASS_PATTERN = /\.[a-zA-Z_][\w-]*/g;
const SKIP_DIRS = '.git,.idea,node_modules,build,out,.gradle,.cache';

let cache: { classes: Set<string>; timestamp: number } | null = null;
const CACHE_TTL_MS = 5_000;

export async function scanLocalClasses(): Promise<Set<string>> {
    if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
        return cache.classes;
    }
    const classes = new Set<string>();
    const files = await vscode.workspace.findFiles(
        '**/*.{css,scss,less}',
        `**/{${SKIP_DIRS}}/**`
    );
    for (const file of files) {
        try {
            const content = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8');
            for (const match of content.matchAll(CLASS_PATTERN)) {
                classes.add(match[0].slice(1));
            }
        } catch {
            // ignore unreadable files
        }
    }
    cache = { classes, timestamp: Date.now() };
    return classes;
}

export function invalidateLocalClassesCache(): void {
    cache = null;
}
