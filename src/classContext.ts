/**
 * Shared helpers for locating CSS class tokens inside Kensington `class:` properties.
 * Handles both string form (`class: 'foo bar'`) and array form (`class: ['foo', 'bar']`).
 */

// These are re-created each call to matchAll so lastIndex is never stale.
const CLASS_STRING_RE = () => /class\s*:\s*(['"`])([^'"`]*)\1/g;
const CLASS_ARRAY_RE  = () => /class\s*:\s*\[([^\]]*)\]/g;
const QUOTED_IN_ARRAY = () => /(['"`])([^'"`]*)\1/g;

export interface ClassToken {
    text: string;
    /** Absolute offset in the document text. */
    offset: number;
}

/**
 * If `docOffset` falls inside a Kensington class token, returns the class name.
 * Otherwise returns undefined.
 */
export function getClassNameAtOffset(docText: string, docOffset: number): string | undefined {
    return getClassTokenAtOffset(docText, docOffset)?.text;
}

/**
 * If `docOffset` falls inside a Kensington class token, returns the full token (with its
 * absolute offset in the document). Callers that need to highlight the class range in the
 * editor should use this instead of `getClassNameAtOffset`, so hyphens aren't split by
 * VS Code's default word regex.
 */
export function getClassTokenAtOffset(docText: string, docOffset: number): ClassToken | undefined {
    for (const token of allClassTokens(docText)) {
        if (docOffset >= token.offset && docOffset <= token.offset + token.text.length) return token;
    }
    return undefined;
}

function stripComments(text: string): string {
    return text
        .replace(/(?<!:)\/\/[^\n]*/g, m => ' '.repeat(m.length))
        .replace(/\/\*[\s\S]*?\*\//g, m => ' '.repeat(m.length));
}

/** Yields every class token in the document with its absolute offset. */
export function* allClassTokens(docText: string): Iterable<ClassToken> {
    const text = stripComments(docText);
    for (const match of text.matchAll(CLASS_STRING_RE())) {
        // Skip backtick template literals that contain expressions — the ${...}
        // fragments would be incorrectly tokenized as class names.
        if (match[1] === '`' && match[2].includes('${')) { continue; }
        const valueStart = match.index! + match[0].indexOf(match[1]) + 1;
        yield* tokenize(match[2], valueStart);
    }
    for (const arrayMatch of text.matchAll(CLASS_ARRAY_RE())) {
        const arrayStart = arrayMatch.index! + arrayMatch[0].indexOf('[') + 1;
        for (const strMatch of arrayMatch[1].matchAll(QUOTED_IN_ARRAY())) {
            if (strMatch[1] === '`' && strMatch[2].includes('${')) { continue; }
            const valueStart = arrayStart + strMatch.index! + 1;
            yield* tokenize(strMatch[2], valueStart);
        }
    }
}

/** Splits a class value string into tokens with offsets relative to docText. */
function* tokenize(value: string, baseOffset: number): Iterable<ClassToken> {
    let i = 0;
    while (i < value.length) {
        while (i < value.length && value[i] === ' ') i++;
        const start = i;
        while (i < value.length && value[i] !== ' ') i++;
        if (i > start) yield { text: value.slice(start, i), offset: baseOffset + start };
    }
}

/** Converts a character offset in `text` to a zero-based line/column pair. */
export function offsetToLineCol(text: string, offset: number): { line: number; character: number } {
    const before = text.slice(0, offset);
    const lines = before.split('\n');
    return { line: lines.length - 1, character: lines[lines.length - 1].length };
}
