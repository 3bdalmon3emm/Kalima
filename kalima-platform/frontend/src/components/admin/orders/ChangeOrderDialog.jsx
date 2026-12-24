/* eslint-disable react/prop-types */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Loader2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import axios from '@/api/axios';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn, translateBackendMessage } from '@/lib/utils';
import { formatCurrency } from '@/lib/storeUtils';
import { MAX_COVER_BYTES, activeItems, canChangeCover, isCoverRequired } from '@/lib/covers';

const REMOVE = 'remove';

/** The cover options of one booklet: none, own, design:<id>, or remove it. */
function CoverPicker({ item, designs, value, file, onChange, onFile, canRemove }) {
    const { t } = useTranslation('admin');
    const options = [
        { key: 'none', label: t('orders.change.originalCover') },
        ...(canChangeCover(item) ? [{ key: 'own', label: t('orders.change.ownCover') }] : []),
        ...designs.map((d) => ({
            key: `design:${d.id}`,
            label: t('orders.change.useDesign', { design: `${t('orders.design.number', { number: d.design_number })}: ${d.products?.title}` }),
        })),
        ...(canRemove ? [{ key: REMOVE, label: t('orders.change.removeBookletToo'), danger: true }] : []),
    ];
    const pick = (e) => {
        const picked = e.target.files?.[0];
        e.target.value = '';
        if (!picked) return;
        if (!picked.type?.startsWith('image/')) toast.error(t('checkout:imageUpload.notImage'));
        else if (picked.size > MAX_COVER_BYTES) toast.error(t('cart:cover.tooLarge', { size: MAX_COVER_BYTES / 1024 / 1024 }));
        else onFile(picked);
    };
    const inputId = `change-cover-file-${item.id}`;
    return (
        <fieldset className="space-y-2 rounded-md border p-3" data-testid={`change-cover-${item.id}`}>
            <legend className="px-1 text-sm font-medium">{item.products?.title}</legend>
            {options.map((option) => (
                <label key={option.key} className={cn('flex cursor-pointer items-center gap-2 text-sm', option.danger && 'text-destructive')}>
                    <input
                        type="radio"
                        name={`cover-${item.id}`}
                        className="h-4 w-4 accent-primary"
                        checked={value === option.key}
                        onChange={() => onChange(option.key)}
                        data-testid={`change-cover-${item.id}-${option.key}`}
                    />
                    {option.label}
                </label>
            ))}
            {value === 'own' && (
                <div className="flex flex-wrap items-center gap-2 ps-6">
                    <Button asChild size="sm" variant="outline">
                        <label htmlFor={inputId} className="cursor-pointer">
                            <Upload className="me-2 h-4 w-4" />
                            {t(file ? 'orders.change.replaceImage' : 'orders.change.uploadImage')}
                        </label>
                    </Button>
                    <input id={inputId} type="file" accept="image/*" className="sr-only" onChange={pick} data-testid={inputId} />
                    {file && <span className="max-w-48 truncate text-xs" title={file.name}>{file.name}</span>}
                </div>
            )}
            {value === 'none' && isCoverRequired(item) && (
                <p className="flex items-start gap-2 text-xs text-highlight">
                    <AlertTriangle className="h-4 w-4 shrink-0" />
                    {t('orders.change.requiredWarning')}
                </p>
            )}
        </fieldset>
    );
}

/**
 * Cancels an item, or changes a booklet's cover, after the order was placed.
 * Shows the new total first; a paid order also records what goes back to the
 * customer and why. action: { type: 'remove' | 'cover', item }.
 */
export default function ChangeOrderDialog({ order, action, onClose, onChanged }) {
    const { t } = useTranslation('admin');
    const { type, item } = action;
    const items = useMemo(() => activeItems(order), [order]);
    const otherDesigns = items.filter((i) => i.is_design && i.id !== item.id);
    const isRemove = type === 'remove';

    // Booklets that need a new cover: those of a cancelled design, or the one being changed.
    const booklets = useMemo(() => {
        if (!isRemove) return [item];
        return item.is_design ? items.filter((i) => i.cover_mode === 'order_design' && i.design_item_id === item.id) : [];
    }, [isRemove, item, items]);

    // Removing the only booklet that uses a design leaves the design alone.
    const lonelyDesign = useMemo(() => {
        if (!isRemove || item.cover_mode !== 'order_design') return null;
        const shared = items.some((i) => i.id !== item.id && i.cover_mode === 'order_design' && i.design_item_id === item.design_item_id);
        return shared ? null : items.find((i) => i.id === item.design_item_id) || null;
    }, [isRemove, item, items]);

    const [choices, setChoices] = useState({});
    const [files, setFiles] = useState({});
    const [dropDesign, setDropDesign] = useState(false);
    const [summary, setSummary] = useState(null);
    const [previewError, setPreviewError] = useState('');
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [saving, setSaving] = useState(false);

    const allChosen = booklets.every((b) => choices[b.id]);
    const missingImage = booklets.some((b) => choices[b.id] === 'own' && b.cover_mode !== 'own' && !files[b.id]);

    const changes = useMemo(() => {
        if (!allChosen) return null;
        const remove_item_ids = isRemove ? [item.id] : [];
        if (dropDesign && lonelyDesign) remove_item_ids.push(lonelyDesign.id);
        const covers = [];
        booklets.forEach((b) => {
            const choice = choices[b.id];
            if (choice === REMOVE) remove_item_ids.push(b.id);
            else if (choice.startsWith('design:')) covers.push({ item_id: b.id, mode: 'order_design', design_item_id: Number(choice.slice(7)) });
            else covers.push({ item_id: b.id, mode: choice });
        });
        return { remove_item_ids, covers };
    }, [allChosen, booklets, choices, dropDesign, isRemove, item.id, lonelyDesign]);

    useEffect(() => {
        setSummary(null);
        setPreviewError('');
        if (!changes) return undefined;
        let active = true;
        axios
            .post(`/purchases/${order.id}/changes/preview`, changes, { suppressErrorToast: true })
            .then((res) => {
                if (!active) return;
                setSummary(res.data.data);
                setAmount(String(Math.abs(res.data.data.suggested_refund)));
            })
            .catch((error) => active && setPreviewError(error?.response?.data?.message || t('orders.change.previewFailed')));
        return () => {
            active = false;
        };
    }, [changes, order.id, t]);

    // A dearer order means the customer still owes the difference.
    const collecting = !!summary && summary.difference < 0;
    const max = !summary ? 0 : collecting ? -summary.difference : summary.difference > 0 ? summary.net_paid : 0;
    const parsed = Number(amount);
    const amountValid = amount.trim() !== '' && Number.isFinite(parsed) && parsed >= 0 && parsed <= max;
    const canSave = !!summary && !saving && !missingImage && (!summary.is_paid || (amountValid && reason.trim().length >= 3));

    const save = async () => {
        setSaving(true);
        try {
            const body = { ...changes };
            if (summary.is_paid) {
                body.refund_amount = collecting ? -parsed : parsed;
                body.reason = reason.trim();
            }
            const data = new FormData();
            data.append('changes', JSON.stringify(body));
            booklets.forEach((b) => choices[b.id] === 'own' && files[b.id] && data.append(`cover_${b.id}`, files[b.id]));
            await axios.post(`/purchases/${order.id}/changes`, data);
            toast.success(t('orders.change.saved'));
            onClose();
            await onChanged();
        } catch (error) {
            console.error('Failed to change the order:', error);
            setSaving(false);
        }
    };

    const title = item.is_design ? `${t('orders.design.number', { number: item.design_number })}: ${item.products?.title}` : item.products?.title;

    return (
        <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
            <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg" data-testid="change-order-dialog">
                <DialogHeader>
                    <DialogTitle>
                        {t(isRemove ? (item.is_design ? 'orders.change.cancelDesign' : 'orders.change.cancelItem') : 'orders.change.changeCover')}
                    </DialogTitle>
                    <DialogDescription>{title}</DialogDescription>
                </DialogHeader>

                {isRemove && booklets.length > 0 && <p className="text-sm">{t('orders.change.bookletsNeedCover')}</p>}
                {booklets.map((b) => (
                    <CoverPicker
                        key={b.id}
                        item={b}
                        designs={otherDesigns}
                        value={choices[b.id]}
                        file={files[b.id]}
                        canRemove={isRemove}
                        onChange={(choice) => setChoices((prev) => ({ ...prev, [b.id]: choice }))}
                        onFile={(file) => setFiles((prev) => ({ ...prev, [b.id]: file }))}
                    />
                ))}

                {lonelyDesign && (
                    <div className="flex items-start gap-2 rounded-md border p-3">
                        <Checkbox id="change-drop-design" checked={dropDesign} onCheckedChange={(v) => setDropDesign(v === true)} data-testid="change-drop-design" />
                        <Label htmlFor="change-drop-design" className="leading-relaxed">
                            {t('orders.change.cancelDesignToo', {
                                design: `${t('orders.design.number', { number: lonelyDesign.design_number })}: ${lonelyDesign.products?.title}`,
                                price: formatCurrency(lonelyDesign.price_at_purchase, t),
                            })}
                        </Label>
                    </div>
                )}

                {previewError && <p className="text-sm text-destructive" role="alert">{translateBackendMessage(previewError)}</p>}

                {summary && (
                    <div className="space-y-2 rounded-md bg-muted/40 p-3 text-sm" data-testid="change-summary">
                        <div className="flex justify-between">
                            <span className="text-muted-foreground">{t('orders.change.oldTotal')}</span>
                            <span>{formatCurrency(summary.old_total, t)}</span>
                        </div>
                        <div className="flex justify-between text-base font-bold">
                            <span>{t('orders.change.newTotal')}</span>
                            <span data-testid="change-new-total">{formatCurrency(summary.new_total, t)}</span>
                        </div>
                        {!summary.is_paid && <p className="text-xs text-muted-foreground">{t('orders.change.notPaidYet')}</p>}
                    </div>
                )}

                {summary?.is_paid && (
                    <div className="space-y-3">
                        {max > 0 && (
                            <div className="space-y-1.5">
                                <Label htmlFor="change-amount">{t(collecting ? 'orders.change.collectAmount' : 'orders.change.refundAmount')}</Label>
                                <Input
                                    id="change-amount"
                                    type="number"
                                    min="0"
                                    max={max}
                                    step="any"
                                    value={amount}
                                    onChange={(e) => setAmount(e.target.value)}
                                    aria-invalid={!amountValid}
                                    data-testid="change-amount"
                                />
                                <p className={cn('text-xs', amountValid ? 'text-muted-foreground' : 'text-destructive')}>
                                    {t('orders.change.amountHint', { suggested: formatCurrency(Math.abs(summary.suggested_refund), t), max: formatCurrency(max, t) })}
                                </p>
                            </div>
                        )}
                        <div className="space-y-1.5">
                            <Label htmlFor="change-reason">
                                {t('orders.change.reason')} <span className="text-destructive">*</span>
                            </Label>
                            <Textarea id="change-reason" rows={2} value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} data-testid="change-reason" />
                        </div>
                    </div>
                )}

                <DialogFooter className="gap-2">
                    <Button variant="outline" onClick={onClose} disabled={saving} data-testid="change-back">{t('orders.change.back')}</Button>
                    <Button variant={isRemove ? 'destructive' : 'default'} onClick={save} disabled={!canSave} data-testid="change-save">
                        {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                        {t('orders.change.confirm')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
