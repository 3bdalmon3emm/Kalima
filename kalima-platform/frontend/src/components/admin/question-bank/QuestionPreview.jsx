import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Circle, Copy, FolderOpen, Link2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import LoadingSpinner from '@/components/ui/loading-spinner';
import { qbGet } from './api';
import MathText from './MathText';
import { columnLetter, mediaUrl } from './api';
import { QuestionFontContext, useQuestionFont } from './fonts';
import AudioPlayer from '@/components/ui/audio-player';

// Easy green, medium orange, hard red, very hard deep red.
const DIFFICULTY_STYLE = {
    easy: 'border-transparent bg-green-600 text-white hover:bg-green-600',
    medium: 'border-transparent bg-orange-500 text-white hover:bg-orange-500',
    hard: 'border-transparent bg-red-600 text-white hover:bg-red-600',
    very_hard: 'border-transparent bg-red-950 text-white hover:bg-red-950 dark:bg-red-900 dark:hover:bg-red-900',
};

// A tracked copy shows, across the top of its card, which question it was
// copied from and in which file; an original shows how many copies follow
// it and opens the list of them and where they are.
export function TrackedStrip({ q }) {
    const { t } = useTranslation('questionBank');
    const [copies, setCopies] = useState(null);
    const [open, setOpen] = useState(false);
    const count = q._count?.tracked_copies || 0;
    if (!q.tracked_from && !count) return null;
    const show = () => {
        setOpen(true);
        setCopies(null);
        qbGet(`/questions/${q.id}/tracked-copies`).then(setCopies).catch(() => setCopies([]));
    };
    const from = q.tracked_from;
    return (
        <div className="space-y-1.5">
            {from && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
                    <Copy className="h-4 w-4 shrink-0" />
                    <span className="font-semibold">{t('tracked.copyOf')}</span>
                    <Badge variant="outline" className="border-amber-400 bg-white font-mono text-amber-900 dark:bg-transparent dark:text-amber-200" dir="ltr">{from.serial}</Badge>
                    {from.folder && (
                        <span className="flex min-w-0 items-center gap-1">
                            <FolderOpen className="h-4 w-4 shrink-0" />
                            <span className="truncate">{t('tracked.inFile', { name: from.folder.name })}</span>
                        </span>
                    )}
                    <Link
                        to={`/admin/question-bank/folders/${from.folder?.id}?focus=${from.passage_id || from.id}`}
                        className="ms-auto font-semibold underline underline-offset-4"
                    >
                        {t('tracked.showOriginal')}
                    </Link>
                </div>
            )}
            {count > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-200">
                    <Link2 className="h-4 w-4 shrink-0" />
                    <span className="font-semibold">{t('tracked.original')}</span>
                    <span>{t('tracked.copies', { count })}</span>
                    <button type="button" onClick={show} className="ms-auto font-semibold underline underline-offset-4">
                        {t('tracked.showCopies')}
                    </button>
                </div>
            )}
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="sm:max-w-lg">
                    <DialogHeader>
                        <DialogTitle>{t('tracked.copiesTitle', { serial: q.serial })}</DialogTitle>
                        <DialogDescription>{t('tracked.copiesHint')}</DialogDescription>
                    </DialogHeader>
                    {!copies ? <div className="flex justify-center py-6"><LoadingSpinner /></div> : (
                        <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
                            {copies.map((c) => (
                                <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-sm">
                                    <Link to={`/admin/question-bank/folders/${c.folder.id}?focus=${c.passage_id || c.id}`} className="font-mono font-semibold underline" dir="ltr">{c.serial}</Link>
                                    <span className="min-w-0 flex-1 truncate text-muted-foreground">{c.folder.breadcrumb.map((x) => x.name).join(' / ')}</span>
                                    {c.archived && <Badge variant="secondary">{t('tracked.archived')}</Badge>}
                                </li>
                            ))}
                        </ul>
                    )}
                </DialogContent>
            </Dialog>
        </div>
    );
}

// The card's edge color: amber for a tracked copy, sky for an original
// that has copies.
export const trackedEdge = (q) => (q.tracked_from
    ? 'border-s-4 border-s-amber-500'
    : q._count?.tracked_copies ? 'border-s-4 border-s-sky-500' : '');

// A small mark next to the serial, so the badges row says it too.
function TrackedMark({ q }) {
    const { t } = useTranslation('questionBank');
    if (q.tracked_from) {
        return <Badge className="gap-1 border-transparent bg-amber-500 text-white hover:bg-amber-500"><Copy className="h-3 w-3" />{t('tracked.copyBadge')}</Badge>;
    }
    if (q._count?.tracked_copies) {
        return <Badge className="gap-1 border-transparent bg-sky-600 text-white hover:bg-sky-600"><Link2 className="h-3 w-3" />{t('tracked.originalBadge')}</Badge>;
    }
    return null;
}

export function QuestionBadges({ q }) {
    const { t } = useTranslation('questionBank');
    return (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <Badge variant="outline" className="font-mono" dir="ltr">{q.serial}</Badge>
            {q.reference_no && <Badge variant="secondary">{t('card.ref')}: {q.reference_no}</Badge>}
            <Badge variant="secondary">{t(`types.${q.type}`)}</Badge>
            {q.difficulty && <Badge className={DIFFICULTY_STYLE[q.difficulty]}>{t(`difficulty.${q.difficulty}`)}</Badge>}
            {q.category && (
                <Badge variant="outline">
                    {q.category.name}{q.subcategory ? ` / ${q.subcategory.name}` : ''}
                </Badge>
            )}
            <TrackedMark q={q} />
        </div>
    );
}

function Media({ image, audio, small }) {
    return (
        <>
            {image?.url && <img src={mediaUrl(image.url)} alt="" className={small ? 'max-h-16 rounded border' : 'max-h-48 rounded border'} />}
            {audio?.url && <AudioPlayer src={mediaUrl(audio.url)} compact />}
        </>
    );
}

// Read-only view of a question as stored in the bank, in its font.
export default function QuestionPreview({ q }) {
    const { t, i18n } = useTranslation('questionBank');
    const [details, setDetails] = useState(false);
    const left = (q.matching_items || []).filter((m) => m.side === 'left');
    const right = (q.matching_items || []).filter((m) => m.side === 'right');
    const letter = (i) => columnLetter(i, i18n.language);
    const pairs = left
        .map((m, i) => ({ n: i + 1, to: right.findIndex((r) => r.id === m.match_item_id) }))
        .filter((p) => p.to >= 0);
    const pairArrow = i18n.dir() === 'rtl' ? '←' : '→';
    const hasDetails = q.explanation_mode !== 'none';
    const look = useQuestionFont(q.font);

    return (
        <QuestionFontContext.Provider value={look}>
        <div className="space-y-3">
            <div className="space-y-2">
                <MathText text={q.stem_text} className="block leading-7" />
                <div className="flex flex-wrap gap-3 items-start">
                    <Media image={q.stem_image} audio={q.stem_audio} />
                </div>
            </div>

            {q.options?.length > 0 && (
                <ul className="space-y-1.5">
                    {q.options.map((o, i) => (
                        <li key={o.id} className={`flex items-start gap-2 rounded px-2 py-1 ${o.is_correct ? 'bg-green-50 dark:bg-green-950/30' : ''}`}>
                            {o.is_correct
                                ? <CheckCircle2 className="h-4 w-4 mt-1 text-green-600 shrink-0 no-flip" />
                                : <Circle className="h-4 w-4 mt-1 text-muted-foreground shrink-0" />}
                            {/* An option's label takes the place of its number. */}
                            <span className={`text-sm shrink-0 min-w-4 ${o.label ? 'font-semibold' : 'text-muted-foreground'}`}>{o.label || i + 1}</span>
                            <div className="space-y-1">
                                <MathText text={o.text} className="text-sm" />
                                <Media image={o.image} small />
                                {details && o.explanation_text && (
                                    <p className="text-xs text-muted-foreground"><MathText text={o.explanation_text} /></p>
                                )}
                                {details && <Media audio={o.explanation_audio} />}
                            </div>
                        </li>
                    ))}
                </ul>
            )}

            {q.type === 'matching' && (
                <div className="space-y-3 text-sm">
                    <div className="grid grid-cols-2 gap-4">
                        <ul className="space-y-1.5">
                            {left.map((m, i) => (
                                <li key={m.id} className="flex items-start gap-2">
                                    <Badge variant="secondary">{i + 1}</Badge>
                                    <div className="space-y-1">
                                        <MathText text={m.text} />
                                        <Media image={m.image} audio={m.audio} small />
                                    </div>
                                </li>
                            ))}
                        </ul>
                        <ul className="space-y-1.5 border-s ps-4">
                            {right.map((m, i) => (
                                <li key={m.id} className="flex items-start gap-2">
                                    <Badge variant="secondary">{letter(i)}</Badge>
                                    <div className="space-y-1">
                                        <MathText text={m.text} />
                                        <Media image={m.image} audio={m.audio} small />
                                    </div>
                                    {!left.some((l) => l.match_item_id === m.id) && (
                                        <Badge variant="outline">{t('editor.decoy')}</Badge>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                    {pairs.length > 0 && (
                        <p className="rounded bg-green-50 px-2 py-1 text-green-700 dark:bg-green-950/30 dark:text-green-400">
                            <span className="font-semibold">{t('card.pairs')}</span>{' '}
                            {pairs.map((p) => `${p.n} ${pairArrow} ${letter(p.to)}`).join(i18n.dir() === 'rtl' ? '،  ' : ',  ')}
                        </p>
                    )}
                </div>
            )}

            {hasDetails && (
                <button type="button" className="text-xs text-primary hover:underline" onClick={() => setDetails((v) => !v)}>
                    {details ? t('card.hideDetails') : t('card.showDetails')}
                </button>
            )}
            {details && (
                <div className="space-y-2 rounded-md bg-muted/50 p-3 text-sm">
                    {q.explanation_mode === 'combined_text' && (
                        <div>
                            <p className="font-medium mb-1">{t('editor.explanation')}</p>
                            <MathText text={q.explanation_text} />
                        </div>
                    )}
                    {q.explanation_mode === 'image' && (
                        <div>
                            <p className="font-medium mb-1">{t('editor.explanation')}</p>
                            <Media image={q.explanation_image} />
                        </div>
                    )}
                </div>
            )}
        </div>
        </QuestionFontContext.Provider>
    );
}
