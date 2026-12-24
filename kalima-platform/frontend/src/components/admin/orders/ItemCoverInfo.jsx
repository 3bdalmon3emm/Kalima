/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { Palette } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { formatCurrency, getImageUrl } from '@/lib/storeUtils';
import { customerCoverOf } from '@/lib/covers';

/** What the cover of an order item is, under its title. */
export default function ItemCoverInfo({ item, items }) {
    const { t } = useTranslation('admin');
    if (item.is_design) {
        const usedOn = items.filter((i) => !i.is_deleted && i.cover_mode === 'order_design' && i.design_item_id === item.id);
        return (
            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid={`order-item-design-${item.id}`}>
                <Badge variant="outline" className="gap-1 border-primary/40 bg-primary/10 text-primary">
                    <Palette className="h-3 w-3" />
                    {t('orders.design.number', { number: item.design_number })}
                </Badge>
                {!item.is_deleted && (
                    <span className="whitespace-normal text-muted-foreground">
                        {usedOn.length > 0
                            ? t('orders.design.usedOn', { booklets: usedOn.map((i) => i.products?.title).join('، ') })
                            : t('orders.design.alone')}
                    </span>
                )}
            </div>
        );
    }
    if (!item.cover_mode) return null;
    const design = items.find((i) => i.id === item.design_item_id);
    const image = customerCoverOf(item);
    return (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs" data-testid={`order-item-cover-${item.id}`}>
            {item.cover_mode === 'own' ? (
                <>
                    {image && (
                        <a href={getImageUrl(image)} target="_blank" rel="noopener noreferrer" className="shrink-0">
                            <img src={getImageUrl(image)} alt={t('orders.design.coverOwn')} className="h-8 w-8 rounded border bg-white object-contain" />
                        </a>
                    )}
                    <span>{t('orders.design.coverOwn')}</span>
                </>
            ) : (
                <span>{t('orders.design.coverFrom', { design: t('orders.design.number', { number: design?.design_number ?? '' }) })}</span>
            )}
            {Number(item.cover_fee) > 0 && (
                <span className="font-semibold text-muted-foreground">+ {formatCurrency(item.cover_fee, t)}</span>
            )}
        </div>
    );
}
