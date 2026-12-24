/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Check, Loader2, Palette, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MAX_COVER_BYTES } from '@/lib/covers';

/**
 * How one booklet's cover is made: the original cover, the customer's own image
 * (with the change fee), or a design bought in the same order (no fee).
 * onChange(itemId, { mode, design_item_id, field_definition_id, file }) saves it.
 */
export default function CoverChoice({ item, designItems = [], fee = 0, baseURL, onChange, allowOrderDesign = true }) {
    const { t } = useTranslation('cart');
    const { cover } = item;
    const [saving, setSaving] = useState(false);
    const [highlight, setHighlight] = useState(false);
    const inputRef = useRef(null);
    const pickedField = useRef(null);

    useEffect(() => {
        if (!cover?.needs_choice) return undefined;
        let timer;
        const show = () => {
            setHighlight(true);
            clearTimeout(timer);
            timer = setTimeout(() => setHighlight(false), 2500);
        };
        window.addEventListener('highlight-missing-fields', show);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('highlight-missing-fields', show);
        };
    }, [cover?.needs_choice]);

    if (!cover) return null;

    const save = async (choice) => {
        if (saving) return;
        setSaving(true);
        try {
            await onChange(item.id, choice);
        } catch (error) {
            console.error('Failed to save the cover choice:', error);
        } finally {
            setSaving(false);
        }
    };

    const pickImage = (fieldId) => {
        pickedField.current = fieldId;
        inputRef.current?.click();
    };

    const handleFile = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!file.type?.startsWith('image/') || file.size === 0) {
            toast.error(t('checkout:imageUpload.notImage'));
            return;
        }
        if (file.size > MAX_COVER_BYTES) {
            toast.error(t('cover.tooLarge', { size: MAX_COVER_BYTES / 1024 / 1024 }));
            return;
        }
        save({ mode: 'own', field_definition_id: pickedField.current, file });
    };

    const firstEmpty = cover.fields.find((f) => !f.value) || cover.fields[0];
    const options = [
        !cover.is_required && {
            key: 'none',
            icon: BookOpen,
            title: t('cover.original'),
            note: t('cover.free'),
            selected: cover.mode === null,
            onClick: () => cover.mode !== null && save({ mode: 'none' }),
        },
        {
            key: 'own',
            icon: Upload,
            title: t('cover.own'),
            note: Number(fee) > 0 ? t('cover.ownFee', { fee: Number(fee) }) : t('cover.free'),
            selected: cover.mode === 'own',
            onClick: () => pickImage(firstEmpty.field_definition_id),
        },
        allowOrderDesign && {
            key: 'order_design',
            icon: Palette,
            title: t('cover.orderDesign'),
            note: designItems.length > 0 ? t('cover.noFee') : t('cover.addDesignFirst'),
            selected: cover.mode === 'order_design',
            disabled: designItems.length === 0,
            onClick: () =>
                cover.mode !== 'order_design' &&
                save({ mode: 'order_design', design_item_id: designItems[0].cart_item_id }),
        },
    ].filter(Boolean);

    return (
        <section
            className={cn(
                'mt-4 rounded-2xl border border-border/50 bg-muted/20 p-4 transition-all',
                highlight && cover.needs_choice && 'ring-2 ring-destructive ring-offset-2 animate-pulse'
            )}
            aria-label={t('cover.title')}
            data-testid={`cover-choice-${item.id}`}
        >
            <div className="mb-3 flex items-center justify-between gap-2">
                <h4 className="text-sm font-bold">
                    {t('cover.title')}
                    {cover.is_required && <span className="ms-0.5 text-destructive">*</span>}
                </h4>
                {saving && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                {!saving && cover.needs_choice && (
                    <span className="text-xs font-bold text-destructive">{t('cover.needsChoice')}</span>
                )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('cover.title')}>
                {options.map(({ key, icon: Icon, title, note, selected, disabled, onClick }) => (
                    <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled || saving}
                        onClick={onClick}
                        className={cn(
                            'flex min-h-16 items-center gap-3 rounded-xl border p-3 text-start transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                            selected ? 'border-primary bg-primary/10' : 'border-border/60 bg-background hover:border-primary/50',
                            disabled && 'cursor-not-allowed opacity-60 hover:border-border/60'
                        )}
                        data-testid={`cover-option-${key}-${item.id}`}
                    >
                        <Icon className={cn('h-5 w-5 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} />
                        <span className="min-w-0 flex-1">
                            <span className="block text-sm font-bold leading-snug">{title}</span>
                            <span className="block text-xs text-muted-foreground">{note}</span>
                        </span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-primary" />}
                    </button>
                ))}
            </div>

            <input
                ref={inputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={handleFile}
                data-testid={`cover-file-${item.id}`}
            />

            {(cover.mode === 'own' || cover.fields.some((f) => f.value)) && (
                <div className="mt-3 space-y-2">
                    {cover.fields.map((field) => (
                        <div key={field.field_definition_id} className="flex flex-wrap items-center gap-3">
                            {field.value ? (
                                <img
                                    src={new URL(field.value, baseURL).toString()}
                                    alt={field.required_field_definitions?.label || ''}
                                    className="h-20 w-20 rounded-lg border bg-white object-contain"
                                />
                            ) : null}
                            {cover.fields.length > 1 && (
                                <span className="text-xs font-bold text-foreground/80">{field.required_field_definitions?.label}</span>
                            )}
                            <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => pickImage(field.field_definition_id)}>
                                <Upload className="me-2 h-4 w-4" />
                                {field.value ? t('replaceImage') : t('uploadImage')}
                            </Button>
                        </div>
                    ))}
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        disabled={saving}
                        onClick={() => save({ mode: 'none' })}
                        data-testid={`cover-remove-${item.id}`}
                    >
                        <Trash2 className="me-2 h-4 w-4" />
                        {Number(cover.fee) > 0 ? t('cover.removeImageAndFee') : t('cover.removeImage')}
                    </Button>
                </div>
            )}

            {cover.mode === 'order_design' && designItems.length > 1 && (
                <div className="mt-3">
                    <p className="mb-2 text-xs font-bold text-foreground/80">{t('cover.whichDesign')}</p>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('cover.whichDesign')}>
                        {designItems.map((design) => {
                            const selected = design.cart_item_id === cover.design_item_id;
                            return (
                                <button
                                    key={design.cart_item_id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    disabled={saving}
                                    onClick={() => !selected && save({ mode: 'order_design', design_item_id: design.cart_item_id })}
                                    className={cn(
                                        'min-h-10 rounded-full border px-4 py-1.5 text-xs font-bold transition-colors',
                                        selected ? 'border-primary bg-primary text-primary-foreground' : 'bg-background hover:border-primary/50'
                                    )}
                                    data-testid={`cover-design-${item.id}-${design.number}`}
                                >
                                    {t('cover.designNumber', { number: design.number })}: {design.title}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}
        </section>
    );
}
