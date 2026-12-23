import { stripUnderline, writeUnderline } from './underline.js';

// Splits a question copied from Word or a PDF into the question text and its
// options. Options are lines that start with a marker such as "أ)", "ب-",
// "a.", "B)", "1-", "(2)", "-" or "•" (a letter may carry a tatweel, as in
// "هـ)"); when no line has a marker, the first
// line is the question and every other line is an option, but only if one of
// them is marked correct (otherwise the whole paste is the question, as in an
// essay question). A trailing "*" or "(صح)" / "(correct)" on an option marks
// it correct. Lines under an option without a marker are that option's
// explanation. With no options (an essay) the whole paste is the question;
// its explanation is written or pasted separately.

const ARABIC_LETTERS = 'أابجدهوزحطيكلمنسعفصقرشتثخذضظغ';
const MARKER = new RegExp(
    String.raw`^\s*(?:[(\[]?\s*(?:[${ARABIC_LETTERS}]ـ?|[a-zA-Z]|\d{1,2}|[٠-٩]{1,2})\s*[)\].\-:ـ–]|[-•●▪◦*–])\s*`,
);
const CORRECT = /\s*(?:\*|\(\s*(?:صح|صحيح|الإجابة|correct|answer)\s*\)|✓|✔)\s*$/i;
// "الشرح:" / "التوضيح:" / "Explanation:" before an explanation line is dropped.
const EXPLANATION_PREFIX = /^\s*(?:ال)?(?:شرح|توضيح|تفسير|explanation)\s*[:：\-]\s*/i;
const QUESTION_PREFIX =/^\s*(?:س\s*\d*\s*[:/\-.)]|سؤال\s*\d*\s*[:/\-.)]|Q\s*\d*\s*[:.)\-]|\d{1,3}\s*[).\-])\s*/i;

// A paste on the folder page ({ text, image }), kept here for the new question
// page it opens. That page reads it only when it was opened by the paste.
let pendingPaste = null;
export const setPendingPaste = (paste) => { pendingPaste = paste; };
export const getPendingPaste = () => pendingPaste;

// Teachers underline the correct answer in Word. A copy from Word carries
// HTML where underlined text sits in <u> or has text-decoration: underline;
// an option line that is mostly underlined gets the "*" correct mark. The
// question itself is never marked: its underlined words ("what is underlined")
// stay underlined.
const BLOCK_TAGS = new Set(['P', 'DIV', 'LI', 'TR', 'TD', 'TH', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'TABLE', 'BLOCKQUOTE']);

function isUnderlined(el) {
    if (el.tagName === 'U' || el.tagName === 'INS') return true;
    const style = (el.getAttribute('style') || '').toLowerCase();
    return /text-decoration[^;]*underline/.test(style) || /text-underline\s*:\s*(?!none)[a-z]/.test(style);
}

function htmlLines(html) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const lines = [];
    let line = { text: '', under: [] };
    const flush = () => {
        if (line.text.trim()) lines.push(line);
        line = { text: '', under: [] };
    };
    const walk = (node, under) => {
        if (node.nodeType === Node.TEXT_NODE) {
            const value = node.nodeValue.replace(/[\s ]+/g, ' ');
            line.text += value;
            for (let i = 0; i < value.length; i++) line.under.push(under);
            return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE || ['STYLE', 'SCRIPT'].includes(node.tagName)) return;
        if (node.tagName === 'BR') return flush();
        const block = BLOCK_TAGS.has(node.tagName);
        if (block) flush();
        node.childNodes.forEach((child) => walk(child, under || isUnderlined(node)));
        if (block) flush();
    };
    walk(doc.body, false);
    flush();
    return lines;
}

const withUnderline = (line) => writeUnderline(line.text, line.under).trim();

// A copy whose underlined words are kept, or null when nothing is underlined.
export function underlinedText(html) {
    if (!html) return null;
    const text = htmlLines(html).map(withUnderline).join('\n');
    return text.includes('<u>') ? text : null;
}

// The pasted text, with "* after each underlined option line. Plain text when
// the paste has no HTML or nothing in it is underlined.
export function pastedText({ text, html }) {
    if (!html) return text || '';
    const lines = htmlLines(html);
    const firstOption = lines.findIndex((l, i) => i > 0 && MARKER.test(l.text));
    let found = false;
    const marked = lines.map((line, i) => {
        const raw = line.text.trim();
        if (i === 0 || i < firstOption) return withUnderline(line);
        // Measure only the option itself, not its "أ)" marker.
        const start = line.text.length - line.text.trimStart().length + (raw.match(MARKER)?.[0].length || 0);
        const chars = line.text.split('').slice(start);
        const flags = line.under.slice(start);
        const visible = chars.filter((c) => c.trim()).length;
        const underlined = chars.filter((c, j) => c.trim() && flags[j]).length;
        if (!visible || underlined / visible < 0.5) return raw;
        found = true;
        return `${raw.replace(CORRECT, '')} *`;
    });
    if (found || marked.some((l) => l.includes('<u>'))) {
        // With no options at all, every line is the question.
        return (found || firstOption > 0 ? marked : lines.map(withUnderline)).join('\n');
    }
    const whole = firstOption < 0 ? underlinedText(html) : null;
    return whole || text || marked.join('\n');
}

// The question type a paste points to: no options is an essay, two options
// with one marked is true/false, more than one marked is multiple answers,
// else a single answer.
export function pastedType({ options }) {
    if (!options.length) return 'essay';
    const correct = options.filter((o) => o.is_correct).length;
    if (options.length === 2 && correct === 1) return 'true_false';
    if (correct > 1) return 'mcq_multi';
    return 'mcq_single';
}

export function parseSmartPaste(raw) {
    const lines = String(raw || '')
        .replace(/\r/g, '')
        .split('\n')
        .map((l) => l.replace(/ /g, ' ').trim())
        .filter(Boolean);
    if (!lines.length) return { stem: '', options: [] };

    // The first line is always the question, even if it is numbered "1-".
    const optionStart = lines.findIndex((l, i) => i > 0 && MARKER.test(l));
    let stemLines;
    // Each option: its own line, then the lines under it (its explanation).
    let optionLines;
    if (optionStart > 0) {
        stemLines = lines.slice(0, optionStart);
        optionLines = [];
        for (const line of lines.slice(optionStart)) {
            if (MARKER.test(line)) optionLines.push({ line, notes: [] });
            else optionLines[optionLines.length - 1].notes.push(line.replace(CORRECT, '').replace(EXPLANATION_PREFIX, ''));
        }
    } else if (lines.slice(1).some((l) => CORRECT.test(l))) {
        stemLines = [lines[0]];
        optionLines = lines.slice(1).map((line) => ({ line, notes: [] }));
    } else {
        stemLines = lines;
        optionLines = [];
    }

    const options = optionLines.map(({ line, notes }) => {
        const is_correct = CORRECT.test(line);
        const text = stripUnderline(line).replace(CORRECT, '').replace(MARKER, '').trim();
        return { text, is_correct, explanation: stripUnderline(notes.join('\n')).trim() };
    }).filter((o) => o.text);
    const written = stemLines.join('\n');
    // The question's number may itself be underlined.
    const lead = written.startsWith('<u>') ? '<u>' : '';
    const stem = (lead + written.slice(lead.length).replace(QUESTION_PREFIX, '')).trim();

    return { stem, options };
}
