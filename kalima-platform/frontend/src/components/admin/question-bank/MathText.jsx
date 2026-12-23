import { Fragment, useMemo } from 'react';
import { splitMath, latexToHtml } from './math';
import { readUnderline } from './underline';
import { useQuestionFontContext } from './fonts';
import { cn } from '@/lib/utils';

// Shows question text with its equations and underlined words, in the question's font and
// size when inside a QuestionFontContext.
function readParts(text) {
    const { plain, under } = readUnderline(text);
    const parts = [];
    let at = 0;
    for (const part of splitMath(plain)) {
        const length = part.value.length + (part.type === 'math' ? 4 : 0);
        if (part.type === 'math') parts.push({ ...part, under: under.slice(at, at + length).some(Boolean) });
        else {
            for (let i = 0; i < length;) {
                let j = i;
                while (j < length && under[at + j] === under[at + i]) j++;
                parts.push({ type: 'text', value: part.value.slice(i, j), under: under[at + i] });
                i = j;
            }
        }
        at += length;
    }
    return parts;
}

export default function MathText({ text, className }) {
    const parts = useMemo(() => readParts(text || ''), [text]);
    const look = useQuestionFontContext();
    if (!text) return null;
    const content = parts.map((part, i) => {
        if (part.type === 'text' && part.under) return <u key={i} className="underline underline-offset-4">{part.value}</u>;
        if (part.type === 'text') return <Fragment key={i}>{part.value}</Fragment>;
        const html = latexToHtml(part.value);
        return html ? (
            <span key={i} dir="ltr" className={cn('inline-block align-middle mx-0.5', part.under && 'border-b border-current')} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
            <code key={i} dir="ltr">{part.value}</code>
        );
    });
    return (
        <span className={cn('whitespace-pre-wrap break-words', className)}>
            {look ? (
                <span style={{ fontFamily: look.family || undefined, fontSize: look.scale !== 1 ? `${look.scale}em` : undefined, lineHeight: 1.9 }}>
                    {content}
                </span>
            ) : content}
        </span>
    );
}
