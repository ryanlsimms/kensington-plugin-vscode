import * as vscode from 'vscode';
import * as path from 'path';

const CLASS_PATTERN = /\.[a-zA-Z_][\w-]*/g;
const SKIP_DIRS = '.git,.idea,node_modules,build,out,.gradle,.cache';

interface ClassCache {
    /** class name → first local CSS file that defines it */
    sources: Map<string, vscode.Uri>;
    timestamp: number;
}

let cache: ClassCache | null = null;
const CACHE_TTL_MS = 30_000;

let _outputChannel: vscode.OutputChannel | undefined;
function log(msg: string): void {
    if (!_outputChannel) { _outputChannel = vscode.window.createOutputChannel('Kensington'); }
    _outputChannel.appendLine(msg);
}

export async function scanLocalClasses(): Promise<Set<string>> {
    return new Set((await scanWithSources()).keys());
}

/** Returns a map of class name → URI of the first local CSS file that defines it. */
export async function scanWithSources(): Promise<Map<string, vscode.Uri>> {
    if (cache && Date.now() - cache.timestamp < CACHE_TTL_MS) {
        return cache.sources;
    }
    const sources = new Map<string, vscode.Uri>();
    const files = await vscode.workspace.findFiles(
        '**/*.{css,scss,less}',
        `**/{${SKIP_DIRS}}/**`
    );
    log(`[scanWithSources] found ${files.length} CSS file(s): ${files.map(f => f.fsPath).join(', ')}`);
    for (const file of files) {
        try {
            const raw = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8');
            const content = stripNoise(raw);
            for (const match of content.matchAll(CLASS_PATTERN)) {
                const name = match[0].slice(1);
                if (!sources.has(name)) sources.set(name, file);
            }
        } catch {
            // ignore unreadable files
        }
    }
    log(`[scanWithSources] extracted ${sources.size} local class name(s)`);
    cache = { sources, timestamp: Date.now() };
    return sources;
}

/**
 * Returns the location of `.$className` in its local CSS file, positioned on
 * the class name identifier (after the dot). Returns undefined for CDN-only classes.
 */
export async function findClassDefinitionLocation(
    className: string
): Promise<vscode.Location | undefined> {
    const sources = await scanWithSources();
    const uri = sources.get(className);
    if (!uri) return undefined;
    return findClassDefinitionInFile(uri, className);
}

/**
 * Finds `.$className` inside a specific CSS file and returns its Location. Used both
 * for local project CSS and for external CSS files resolved via link references.
 */
export async function findClassDefinitionInFile(
    uri: vscode.Uri,
    className: string
): Promise<vscode.Location | undefined> {
    try {
        const raw = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
        const pattern = new RegExp(`\\.${escapeRegex(className)}(?![a-zA-Z0-9_-])`);
        const match = pattern.exec(raw);
        if (!match) return undefined;
        const offset = match.index + 1; // +1 to land on identifier, not dot
        const { line, character } = offsetToLineCol(raw, offset);
        return new vscode.Location(uri, new vscode.Position(line, character));
    } catch {
        return undefined;
    }
}

export function invalidateLocalClassesCache(): void {
    cache = null;
}

// Strip block comments and quoted strings to avoid false-positive class name
// matches inside property values or string literals.
export function stripNoise(content: string): string {
    return content
        .replace(/\/\*.*?\*\//gs, '')
        .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '')
        .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, '');
}

function escapeRegex(s: string): string {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function offsetToLineCol(text: string, offset: number): { line: number; character: number } {
    const before = text.slice(0, offset);
    const lines = before.split('\n');
    return { line: lines.length - 1, character: lines[lines.length - 1].length };
}

export function localClassDisplayName(uri: vscode.Uri): string {
    return path.basename(uri.fsPath);
}
