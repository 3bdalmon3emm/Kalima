import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X, PlusCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import CategoryPicker from './CategoryPicker';

export default function CategoriesManager({ product, onAttach, onDetach, loading }) {
    const { t } = useTranslation('admin');
    const [picked, setPicked] = useState(null);
    const attachedCategories = product?.product_categories ?? [];
    const attachedIds = new Set(attachedCategories.map(pc => pc.category_id));

    const canAttach = picked && !attachedIds.has(picked.id);

    const handleAttach = () => {
        if (!canAttach) return;
        onAttach([picked.id]);
        setPicked(null);
    };

    return (
        <div className="space-y-3" data-testid="categories-manager">
            {/* Attached categories */}
            <div className="flex flex-wrap gap-2 min-h-8">
                {attachedCategories.length === 0 ? (
                    <p className="text-sm text-muted-foreground">{t('products.detail.noCategories')}</p>
                ) : (
                    attachedCategories.map((pc) => (
                        <Badge key={pc.id} variant="secondary" className="flex items-center gap-1.5 pe-1">
                            {pc.categories?.title}
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => onDetach(pc.category_id)}
                                className="rounded-full hover:bg-destructive/20 p-0.5 transition-colors disabled:opacity-50"
                                data-testid={`category-detach-${pc.category_id}`}
                                aria-label={`Remove ${pc.categories?.title}`}
                            >
                                <X className="h-3 w-3" />
                            </button>
                        </Badge>
                    ))
                )}
            </div>

            {/* Cascading picker */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-2">
                <CategoryPicker value={picked} onChange={setPicked} disabled={loading} testId="categories-manager" />

                <Button
                    type="button"
                    size="sm"
                    disabled={!canAttach || loading}
                    onClick={handleAttach}
                    className="shrink-0"
                    data-testid="categories-manager-attach-button"
                >
                    <PlusCircle className="me-2 h-4 w-4" />
                    {t('products.detail.attachCategory')}
                </Button>
            </div>
        </div>
    );
}
