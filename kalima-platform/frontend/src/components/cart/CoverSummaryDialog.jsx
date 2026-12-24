/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { BookOpen, Palette } from 'lucide-react';
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { bookletsUsingDesign, isDesignProduct } from '@/lib/covers';

/** What goes on each booklet, to confirm before paying. */
export default function CoverSummaryDialog({ open, onOpenChange, cart, baseURL, onConfirm }) {
    const { t } = useTranslation('cart');
    const items = cart?.cart_items || [];
    const booklets = items.filter((item) => item.cover);
    const designs = items.filter(isDesignProduct);
    const designOf = (id) => designs.find((d) => d.id === id);

    const coverText = ({ cover }) => {
        if (cover.mode === 'own') {
            return Number(cover.fee) > 0 ? t('cover.summaryOwnFee', { fee: Number(cover.fee) }) : t('cover.summaryOwn');
        }
        if (cover.mode === 'order_design') {
            const design = designOf(cover.design_item_id);
            return `${t('cover.designNumber', { number: design?.design_number })}: ${design?.products?.title || ''}`;
        }
        return t('cover.original');
    };

    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent className="max-h-[85vh] overflow-y-auto">
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('cover.summaryTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('cover.summaryDescription')}</AlertDialogDescription>
                </AlertDialogHeader>
                <ul className="divide-y rounded-xl border" data-testid="cover-summary-list">
                    {booklets.map((item) => {
                        const image = item.cover.mode === 'own' && item.cover.fields.find((f) => f.value)?.value;
                        return (
                            <li key={item.id} className="flex items-center gap-3 p-3">
                                {image ? (
                                    <img src={new URL(image, baseURL).toString()} alt="" className="h-12 w-12 shrink-0 rounded-lg border bg-white object-contain" />
                                ) : (
                                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                        {item.cover.mode ? <Palette className="h-5 w-5" /> : <BookOpen className="h-5 w-5" />}
                                    </span>
                                )}
                                <div className="min-w-0 text-start">
                                    <p className="text-sm font-bold">{item.products?.title}</p>
                                    <p className="text-xs text-muted-foreground">{coverText(item)}</p>
                                </div>
                            </li>
                        );
                    })}
                    {designs
                        .filter((d) => bookletsUsingDesign(items, d.id).length === 0)
                        .map((d) => (
                            <li key={d.id} className="flex items-center gap-3 p-3">
                                <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                                    <Palette className="h-5 w-5" />
                                </span>
                                <div className="min-w-0 text-start">
                                    <p className="text-sm font-bold">
                                        {t('cover.designNumber', { number: d.design_number })}: {d.products?.title}
                                    </p>
                                    <p className="text-xs text-muted-foreground">{t('cover.designAlone')}</p>
                                </div>
                            </li>
                        ))}
                </ul>
                <AlertDialogFooter>
                    <AlertDialogCancel data-testid="cover-summary-back">{t('cover.summaryBack')}</AlertDialogCancel>
                    <AlertDialogAction onClick={onConfirm} data-testid="cover-summary-confirm">
                        {t('cover.summaryConfirm')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    );
}
