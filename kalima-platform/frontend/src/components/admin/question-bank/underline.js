import { MATH_OPEN, MATH_CLOSE } from './mathMarks.js';

// Underlined words in a question or passage are stored inside the text as
// <u>...</u>. Options never keep an underline: it could give the answer away
// (the server removes it when saving).

const TAG = /<\/?u>/gi;

export const stripUnderline = (text) => String(text || '').replace(TAG, '');
export const hasUnderline = (text) => /<u>/i.test(text || '');

// The text without its tags, and for each character whether it is underlined.
export function readUnderline(text) {
    const raw = String(text || '');
    const under = [];
    let plain = '';
    let on = false;
    let at = 0;
    const take = (piece) => {
        plain += piece;
        for (let i = 0; i < piece.length; i++) under.push(on);
    };
    for (const m of raw.matchAll(TAG)) {
        take(raw.slice(at, m.index));
        on = m[0][1] !== '/';
        at = m.index + m[0].length;
    }
    take(raw.slice(at));
    return { plain, under };
}

// Puts the tags back. Spaces at the ends of an underlined stretch are left
// out of it, and an equation is underlined whole or not at all.
export function writeUnderline(plain, under) {
    const flags = [...under];
    for (let s = plain.indexOf(MATH_OPEN); s >= 0;) {
        const e = plain.indexOf(MATH_CLOSE, s + 2);
        if (e < 0) break;
        const any = flags.slice(s, e + 2).some(Boolean);
        for (let i = s; i < e + 2; i++) flags[i] = any;
        s = plain.indexOf(MATH_OPEN, e + 2);
    }
    let out = '';
    for (let i = 0; i < plain.length;) {
        let j = i;
        while (j < plain.length && !!flags[j] === !!flags[i]) j++;
        const piece = plain.slice(i, j);
        const core = piece.trim();
        if (flags[i] && core) {
            const lead = piece.indexOf(core);
            out += `${piece.slice(0, lead)}<u>${core}</u>${piece.slice(lead + core.length)}`;
        } else out += piece;
        i = j;
    }
    return out;
}

// Underlines the selected part of a field's text, or removes the underline if
// all of it has one. With nothing selected it works on the word at the cursor.
// Positions are in the text with its tags. Returns null if there is no word.
export function toggleUnderline(text, start, end) {
    const raw = String(text || '');
    const { plain, under } = readUnderline(raw);
    // A position inside a tag counts as the position before it.
    const toPlain = (pos) => {
        let p = pos;
        for (const m of raw.matchAll(TAG)) if (pos > m.index) p -= Math.min(m[0].length, pos - m.index);
        return p;
    };
    let a = toPlain(start);
    let b = toPlain(end);
    if (a === b) {
        while (a > 0 && /\S/.test(plain[a - 1])) a--;
        while (b < plain.length && /\S/.test(plain[b])) b++;
    }
    while (a < b && /\s/.test(plain[a])) a++;
    while (b > a && /\s/.test(plain[b - 1])) b--;
    if (a === b) return null;
    let on = false;
    for (let i = a; i < b; i++) if (!under[i] && /\S/.test(plain[i])) on = true;
    for (let i = a; i < b; i++) under[i] = on;
    return writeUnderline(plain, under);
}
