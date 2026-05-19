import * as vscode from 'vscode';
import * as https from 'https';
import * as http from 'http';
import * as path from 'path';
import * as fs from 'fs';
import * as crypto from 'crypto';

const CLASS_PATTERN = /\.[a-zA-Z_][\w-]*/g;
const CDN_URL_PATTERN = /https?:\/\/\S+\.css(?:[?#][^\s"')]*)?/g;
const SCAN_EXTENSIONS = 'html,htm,css,scss,less,js,ts,mjs,cjs';
const SKIP_DIRS = '.git,.idea,node_modules,build,out,.gradle,.cache';
const CACHE_TTL_MS = 24 * 60 * 60 * 1_000;

export class CdnCssCache {
    private classNames = new Set<string>();
    private readonly cacheDir: string;

    constructor(context: vscode.ExtensionContext) {
        this.cacheDir = path.join(context.globalStorageUri.fsPath, 'cdn-css');
        fs.mkdirSync(this.cacheDir, { recursive: true });
        this.loadFromDisk();
    }

    getClassNames(): Set<string> {
        return this.classNames;
    }

    async refresh(progress?: vscode.Progress<{ message?: string }>): Promise<void> {
        const urls = await this.detectCdnCssUrls();
        const expectedFiles = new Set(urls.map(u => this.urlToFileName(u)));

        for (const file of fs.readdirSync(this.cacheDir)) {
            if (file.endsWith('.css') && !expectedFiles.has(file)) {
                fs.unlinkSync(path.join(this.cacheDir, file));
            }
        }

        let changed = false;
        for (let i = 0; i < urls.length; i++) {
            progress?.report({ message: `${i + 1}/${urls.length}: ${urls[i]}` });
            if (await this.fetchIfStale(urls[i])) { changed = true; }
        }

        if (changed) { this.loadFromDisk(); }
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

    private async detectCdnCssUrls(): Promise<string[]> {
        const urls = new Set<string>();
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
            } catch { /* ignore */ }
        }
        return Array.from(urls);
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
