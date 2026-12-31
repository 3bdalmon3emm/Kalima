/* eslint-disable react/prop-types */
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BookOpen, Loader2, Palette, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { MAX_COVER_BYTES } from '@/lib/covers';

/**
 * How one booklet's cover is made: the original cover, the customer's own image
 * (with the change fee), or a design bought in the same order (no fee).
 * onChange(itemId, { mode, design_item_id, field_definition_id, file }) saves it.
 * With several designs in the order none is picked for the customer: the choice is
 * saved once they say which one. onPickingChange(itemId, bool) tells when it is open.
 */
export default function CoverChoice({ item, designItems = [], fee = 0, baseURL, onChange, onPickingChange, allowOrderDesign = true }) {
    const { t } = useTranslation('cart');
    const { cover } = item;
    const [saving, setSaving] = useState(false);
    const [highlight, setHighlight] = useState(false);
    const [pickingOpen, setPickingOpen] = useState(false);
    const picking = pickingOpen && designItems.length > 1 && cover?.mode !== 'order_design';
    const mustChoose = !!cover?.needs_choice || picking;
    const inputRef = useRef(null);
    const pickedField = useRef(null);

    useEffect(() => {
        if (!picking) return undefined;
        onPickingChange?.(item.id, true);
        return () => onPickingChange?.(item.id, false);
    }, [picking, item.id, onPickingChange]);

    useEffect(() => {
        if (!mustChoose) return undefined;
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
    }, [mustChoose]);

    if (!cover) return null;

    const save = async (choice) => {
        if (saving) return;
        setSaving(true);
        try {
            await onChange(item.id, choice);
            setPickingOpen(false);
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
            selected: !picking && cover.mode === null,
            onClick: () => (cover.mode === null ? setPickingOpen(false) : save({ mode: 'none' })),
        },
        {
            key: 'own',
            icon: Upload,
            title: t('cover.own'),
            note: Number(fee) > 0 ? t('cover.ownFee', { fee: Number(fee) }) : null,
            selected: !picking && cover.mode === 'own',
            onClick: () => pickImage(firstEmpty.field_definition_id),
        },
        allowOrderDesign && {
            key: 'order_design',
            icon: Palette,
            title: t('cover.orderDesign'),
            selected: picking || cover.mode === 'order_design',
            disabled: designItems.length === 0,
            onClick: () => {
                if (cover.mode === 'order_design') return;
                if (designItems.length > 1) setPickingOpen(true);
                else save({ mode: 'order_design', design_item_id: designItems[0].cart_item_id });
            },
        },
    ].filter(Boolean);

    return (
        <section
            className={cn(
                'mt-4 rounded-xl transition-all',
                highlight && mustChoose && 'ring-2 ring-destructive ring-offset-2 animate-pulse'
            )}
            aria-label={t('cover.title')}
            data-testid={`cover-choice-${item.id}`}
        >
            <div className="mb-2 flex min-h-5 items-center gap-2">
                <h4 className="text-xs font-bold text-muted-foreground">
                    {t('cover.title')}
                    {cover.is_required && <span className="ms-0.5 text-destructive">*</span>}
                </h4>
                {saving && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                {!saving && mustChoose && (
                    <span className="text-xs font-bold text-destructive">{t('cover.needsChoice')}</span>
                )}
            </div>

            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('cover.title')}>
                {options.map(({ key, icon: Icon, title, note, selected, disabled, onClick }) => (
                    <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={disabled || saving}
                        onClick={onClick}
                        className={cn(
                            'inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
                            selected
                                ? 'border-primary bg-primary/10 text-primary'
                                : 'border-border bg-background text-foreground/80 hover:border-primary/50',
                            disabled && 'cursor-not-allowed opacity-50 hover:border-border'
                        )}
                        data-testid={`cover-option-${key}-${item.id}`}
                    >
                        <Icon className={cn('h-3.5 w-3.5 shrink-0', selected ? 'text-primary' : 'text-muted-foreground')} />
                        {title}
                        {note && <span className="font-normal text-muted-foreground">({note})</span>}
                    </button>
                ))}
            </div>

            {allowOrderDesign && designItems.length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">{t('cover.addDesignFirst')}</p>
            )}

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

            {cover.mode === 'order_design' && designItems.length === 1 && (
                <p className="mt-3 text-xs font-bold text-foreground/80" data-testid={`cover-applied-${item.id}`}>
                    {t('cover.applied', { design: `${t('cover.designNumber', { number: designItems[0].number })}: ${designItems[0].title}` })}
                </p>
            )}

            {(picking || cover.mode === 'order_design') && designItems.length > 1 && (
                <div className="mt-3">
                    <p className="mb-2 text-xs font-bold text-foreground/80">{t('cover.whichDesign')}</p>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('cover.whichDesign')}>
                        {designItems.map((design) => {
                            const selected = cover.mode === 'order_design' && design.cart_item_id === cover.design_item_id;
                            return (
                                <button
                                    key={design.cart_item_id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    disabled={saving}
                                    onClick={() => !selected && save({ mode: 'order_design', design_item_id: design.cart_item_id })}
                                    className={cn(
                                        'min-h-9 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors',
                                        selected ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background hover:border-primary/50'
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
