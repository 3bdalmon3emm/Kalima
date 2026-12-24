/* eslint-disable react/prop-types */
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, ImageDown, Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import axios from '@/api/axios';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { formatOrderDate, getImageUrl } from '@/lib/storeUtils';
import { DESIGN_STATUS_CLASS, customerCoverOf, itemsNeedingDesign } from '@/lib/covers';
import { downloadFinalDesign } from '@/lib/finalDesign';

const MAX_DESIGN_MB = 100;
const ACCEPT = '.pdf,.jpg,.jpeg,.png,.webp,.tif,.tiff,.psd,.ai,.eps,.cdr,.zip,.rar';

/** The finished design of every item that needs one: upload, replace, download. */
export default function OrderDesignsSection({ order, onChanged }) {
    const { t, i18n } = useTranslation('admin');
    const [busyId, setBusyId] = useState(null);
    const [progress, setProgress] = useState(0);
    const inputRef = useRef(null);
    const targetId = useRef(null);
    const needed = itemsNeedingDesign(order);
    if (needed.length === 0) return null;

    const run = async (itemId, action) => {
        setBusyId(itemId);
        setProgress(0);
        try {
            await action();
        } catch (error) {
            console.error('Final design action failed:', error);
        } finally {
            setBusyId(null);
        }
    };

    const handleFile = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > MAX_DESIGN_MB * 1024 * 1024) {
            toast.error(t('orders.design.tooLarge', { size: MAX_DESIGN_MB }));
            return;
        }
        const itemId = targetId.current;
        run(itemId, async () => {
            const data = new FormData();
            data.append('file', file);
            await axios.post(`/purchases/${order.id}/items/${itemId}/final-design`, data, {
                onUploadProgress: (p) => p.total && setProgress(Math.round((p.loaded / p.total) * 100)),
            });
            toast.success(t('orders.design.uploaded'));
            await onChanged();
        });
    };

    const doneCount = needed.filter((i) => i.final_design_key).length;

    return (
        <section className="space-y-4 rounded-md border p-4" data-testid="order-designs-section">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-medium">{t('orders.design.title')}</h3>
                <Badge variant="outline" className={DESIGN_STATUS_CLASS[order.design_status]}>
                    {t(`orders.design.status.${order.design_status}`)} ({doneCount}/{needed.length})
                </Badge>
            </div>
            <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={handleFile} data-testid="order-design-file" />
            <ul className="space-y-3">
                {needed.map((item) => {
                    const source = order.purchase_items.find((i) => i.id === item.design_item_id);
                    const ownImage = customerCoverOf(item);
                    const busy = busyId === item.id;
                    const done = !!item.final_design_key;
                    return (
                        <li key={item.id} className="space-y-2 rounded-md border p-3" data-testid={`order-design-${item.id}`}>
                            <div className="flex flex-wrap items-start justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-sm font-medium">{item.products?.title}</p>
                                    <p className="text-xs text-muted-foreground">
                                        {item.is_design && t('orders.design.number', { number: item.design_number })}
                                        {item.cover_mode === 'order_design' && t('orders.design.coverFrom', { design: t('orders.design.number', { number: source?.design_number ?? '' }) })}
                                        {item.cover_mode === 'own' && t('orders.design.coverOwn')}
                                    </p>
                                </div>
                                <Badge variant="outline" className={DESIGN_STATUS_CLASS[done ? 'done' : 'pending']}>
                                    {t(`orders.design.item.${done ? 'done' : 'pending'}`)}
                                </Badge>
                            </div>
                            {done && (
                                <p className="break-all text-xs text-muted-foreground">
                                    {item.final_design_name}
                                    {' • '}{formatOrderDate(item.final_design_at, i18n.language)}
                                    {item.final_design_by_user?.name && ` • ${t('orders.details.by')} ${item.final_design_by_user.name}`}
                                </p>
                            )}
                            <div className="flex flex-wrap gap-2">
                                {ownImage && (
                                    <Button asChild size="sm" variant="outline">
                                        <a href={getImageUrl(ownImage)} target="_blank" rel="noopener noreferrer">
                                            <ImageDown className="me-2 h-4 w-4" />
                                            {t('orders.design.customerImage')}
                                        </a>
                                    </Button>
                                )}
                                {done && (
                                    <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => run(item.id, () => downloadFinalDesign(order.id, item.id, item.final_design_name))} data-testid={`order-design-download-${item.id}`}>
                                        <Download className="me-2 h-4 w-4" />
                                        {t('orders.design.download')}
                                    </Button>
                                )}
                                <Button
                                    size="sm"
                                    variant={done ? 'outline' : 'default'}
                                    disabled={busyId !== null}
                                    onClick={() => {
                                        targetId.current = item.id;
                                        inputRef.current?.click();
                                    }}
                                    data-testid={`order-design-upload-${item.id}`}
                                >
                                    {busy ? <Loader2 className="me-2 h-4 w-4 animate-spin" /> : <Upload className="me-2 h-4 w-4" />}
                                    {busy && progress > 0 ? `${progress}%` : t(done ? 'orders.design.replace' : 'orders.design.upload')}
                                </Button>
                                {done && (
                                    <Button
                                        size="sm"
                                        variant="ghost"
                                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                                        disabled={busyId !== null}
                                        onClick={() => run(item.id, async () => {
                                            await axios.delete(`/purchases/${order.id}/items/${item.id}/final-design`);
                                            await onChanged();
                                        })}
                                        data-testid={`order-design-remove-${item.id}`}
                                    >
                                        <Trash2 className="me-2 h-4 w-4" />
                                        {t('orders.design.removeFile')}
                                    </Button>
                                )}
                            </div>
                        </li>
                    );
                })}
            </ul>
        </section>
    );
}
