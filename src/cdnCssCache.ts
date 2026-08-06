import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';
import { stripNoise } from './cssScanner';

const CLASS_PATTERN = /\.[a-zA-Z_][\w-]*/g;
const CDN_URL_PATTERN = /https?:\/\/\S+\.css(?:[?#][^\s"')]*)?/g;
// Path-like references ending in .css (word chars, `/`, `.`, `-`). Runs on content that
// has already had CDN URLs stripped so we don't re-catch remnants of those.
const LOCAL_CSS_PATH_PATTERN = /[\w./\-]+\.css/g;
const LEADING_RELATIVE_PATTERN = /^(\.\.?\/)+/;
const SCAN_EXTENSIONS = 'html,htm,css,scss,less,js,ts,mjs,cjs';
const SKIP_DIRS = '.git,.idea,node_modules,build,out,.gradle,.cache';
// Excludes only VCS/IDE metadata — node_modules et al. are intentionally traversed here
// because the referenced CSS often lives inside them.
const UNRESTRICTED_SKIP_DIRS = '.git,.idea,.gradle';
const CACHE_TTL_MS = 24 * 60 * 60 * 1_000;

export class CdnCssCache {
    private classNames = new Set<string>();
    /** Class names extracted from CSS files resolved via non-CDN link references (e.g. node_modules). */
    private externalClassNames = new Set<string>();
    /** class name → first external CSS file that defines it, for go-to-definition. */
    private externalClassFiles = new Map<string, vscode.Uri>();
    private readonly cacheDir: string;

    constructor(context: vscode.ExtensionContext) {
        this.cacheDir = path.join(context.globalStorageUri.fsPath, 'cdn-css');
        fs.mkdirSync(this.cacheDir, { recursive: true });
        this.loadFromDisk();
    }

    getClassNames(): Set<string> {
        return new Set([...this.classNames, ...this.externalClassNames]);
    }

    /**
     * Returns the URI of the external CSS file that defines the given class, or undefined
     * if the class isn't from a resolved link reference. Local project classes are found
     * by the CSS scanner, not this method.
     */
    getClassFile(className: string): vscode.Uri | undefined {
        return this.externalClassFiles.get(className);
    }

    async refresh(progress?: vscode.Progress<{ message?: string }>): Promise<void> {
        const { cdnUrls, localPaths } = await this.detectCssReferences();
        const expectedFiles = new Set(cdnUrls.map(u => this.urlToFileName(u)));

        for (const file of fs.readdirSync(this.cacheDir)) {
            if (file.endsWith('.css') && !expectedFiles.has(file)) {
                fs.unlinkSync(path.join(this.cacheDir, file));
            }
        }

        let changed = false;
        for (let i = 0; i < cdnUrls.length; i++) {
            progress?.report({ message: `${i + 1}/${cdnUrls.length}: ${cdnUrls[i]}` });
            if (await this.fetchIfStale(cdnUrls[i])) { changed = true; }
        }

        if (changed) { this.loadFromDisk(); }

        await this.resolveExternalReferences(localPaths);
    }

    private loadFromDisk(): void {
        const names = new Set<string>();
        for (const file of fs.readdirSync(this.cacheDir)) {
            if (!file.endsWith('.css')) { continue; }
            try {
                const content = fs.readFileSync(path.join(this.cacheDir, file), 'utf8');
                for (const match of content.matchAll(CLASS_PATTERN)) {
                    names.add(match[0].slice(1));
                }
            } catch { /* ignore */ }
        }
        this.classNames = names;
    }

    private async detectCssReferences(): Promise<{ cdnUrls: string[]; localPaths: Set<string> }> {
        const urls = new Set<string>();
        const localPaths = new Set<string>();
        const files = await vscode.workspace.findFiles(
            `**/*.{${SCAN_EXTENSIONS}}`,
            `**/{${SKIP_DIRS}}/**`
        );
        for (const file of files) {
            try {
                const raw = Buffer.from(await vscode.workspace.fs.readFile(file)).toString('utf8');
                const ext = path.extname(file.fsPath).slice(1);
                const content = stripComments(raw, ext);
                for (const match of content.matchAll(CDN_URL_PATTERN)) {
                    urls.add(match[0]);
                }
                const nonCdn = content.replace(CDN_URL_PATTERN, '');
                for (const match of nonCdn.matchAll(LOCAL_CSS_PATH_PATTERN)) {
                    const normalized = match[0]
                        .split('?')[0]
                        .split('#')[0]
                        .replace(/^\/+/, '')
                        .replace(LEADING_RELATIVE_PATTERN, '');
                    // Require at least one path separator: bare filenames collide too easily.
                    if (normalized.includes('/') && normalized.endsWith('.css')) {
                        localPaths.add(normalized);
                    }
                }
            } catch { /* ignore */ }
        }
        return { cdnUrls: Array.from(urls), localPaths };
    }

    /**
     * Resolves non-CDN CSS link references (e.g. `/vendor/bootstrap/css/bootstrap.min.css`
     * served out of `node_modules/bootstrap/dist` via an express.static rewrite) to actual
     * CSS files anywhere in the workspace, then extracts their class names.
     *
     * Matching is progressive: try the full suffix, then drop leading path segments until a
     * match is found or we bottom out at the filename. All matches at the deepest matching
     * level are used (per user preference to accept ambiguity over misses).
     */
    private async resolveExternalReferences(suffixes: Set<string>): Promise<void> {
        if (suffixes.size === 0) {
            this.externalClassNames = new Set();
            this.externalClassFiles = new Map();
            return;
        }
        const filenames = new Set(
            Array.from(suffixes).map(s => s.substring(s.lastIndexOf('/') + 1).toLowerCase())
        );
        const cssFiles = await vscode.workspace.findFiles(
            '**/*.css',
            `**/{${UNRESTRICTED_SKIP_DIRS}}/**`
        );
        const candidatesByName = new Map<string, vscode.Uri[]>();
        for (const uri of cssFiles) {
            const name = path.basename(uri.fsPath).toLowerCase();
            if (!filenames.has(name)) { continue; }
            const list = candidatesByName.get(name) ?? [];
            list.push(uri);
            candidatesByName.set(name, list);
        }

        const matchedFiles = new Set<vscode.Uri>();
        for (const suffix of suffixes) {
            const name = suffix.substring(suffix.lastIndexOf('/') + 1).toLowerCase();
            const candidates = candidatesByName.get(name);
            if (!candidates) { continue; }
            let remaining = suffix;
            // Normalize path separators for cross-platform match (Windows uses '\\').
            const endsWithSuffix = (fsPath: string, suffixPath: string): boolean => {
                const normalized = fsPath.replace(/\\/g, '/');
                return normalized.endsWith('/' + suffixPath);
            };
            while (true) {
                const matches = candidates.filter(uri => endsWithSuffix(uri.fsPath, remaining));
                if (matches.length > 0) {
                    matches.forEach(uri => matchedFiles.add(uri));
                    break;
                }
                const slashIdx = remaining.indexOf('/');
                if (slashIdx < 0) {
                    // No more segments to drop; accept every same-named file as a match.
                    candidates.forEach(uri => matchedFiles.add(uri));
                    break;
                }
                remaining = remaining.substring(slashIdx + 1);
            }
        }

        const externalNames = new Set<string>();
        const externalFiles = new Map<string, vscode.Uri>();
        for (const uri of matchedFiles) {
            try {
                const raw = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');
                const content = stripNoise(raw);
                for (const match of content.matchAll(CLASS_PATTERN)) {
                    const name = match[0].slice(1);
                    externalNames.add(name);
                    if (!externalFiles.has(name)) { externalFiles.set(name, uri); }
                }
            } catch { /* ignore unreadable files */ }
        }
        this.externalClassNames = externalNames;
        this.externalClassFiles = externalFiles;
    }

    private fetchIfStale(url: string): Promise<boolean> {
        const file = path.join(this.cacheDir, this.urlToFileName(url));
        const stale = !fs.existsSync(file) ||
            Date.now() - fs.statSync(file).mtimeMs > CACHE_TTL_MS;
        if (!stale) { return Promise.resolve(false); }

        return new Promise(resolve => {
            const get = url.startsWith('https') ? https.get : http.get;
            const req = get(url, { timeout: 15_000 }, res => {
                let data = '';
                res.on('data', (chunk: string) => { data += chunk; });
                res.on('end', () => {
                    try { fs.writeFileSync(file, data); resolve(true); }
                    catch { resolve(false); }
                });
            });
            req.setTimeout(5_000, () => req.destroy());
            req.on('error', () => resolve(false));
        });
    }

    private urlToFileName(url: string): string {
        return crypto.createHash('md5').update(url).digest('hex') + '.css';
    }
}

function stripComments(content: string, ext: string): string {
    switch (ext) {
        case 'html': case 'htm':
            return content.replace(/<!--.*?-->/gs, '');
        case 'css': case 'scss': case 'less':
            return content.replace(/\/\*.*?\*\//gs, '');
        case 'js': case 'ts': case 'mjs': case 'cjs':
            return content
                .replace(/\/\*.*?\*\//gs, '')
                .replace(/(?<!:)\/\/[^\n]*/g, '');
        default:
            return content;
    }
}
