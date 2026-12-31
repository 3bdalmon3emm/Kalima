import { useTranslation } from 'react-i18next';
import { formatOrderDate } from '@/lib/storeUtils';
import { itemsNeedingDesign } from '@/lib/covers';

export default function StatusTimeline({ order }) {
    const { t, i18n } = useTranslation('admin');
    const isRtl = i18n.dir() === 'rtl';

    if (!order) return null;

    const steps = [
        {
            key: 'created',
            label: 'Created',
            date: order.created_at,
            user: order.users?.name,
            active: true, // always created
        },
        {
            key: 'paid',
            label: 'Paid',
            date: order.paid_at,
            user: order.paid_by_user?.name,
            active: !!order.paid_at,
        },
        {
            key: 'received',
            label: 'Received',
            date: order.received_at,
            user: order.received_by_user?.name,
            active: !!order.received_at,
        }
    ];

    if (order.status === 'returned') {
        steps.push({
            key: 'returned',
            label: 'Returned',
            date: order.returned_at,
            user: order.returned_by_user?.name,
            active: true,
        });
    } else {
        steps.push({
            key: 'confirmed',
            label: 'Confirmed',
            date: order.confirmed_at,
            user: order.confirmed_by_user?.name,
            active: !!order.confirmed_at,
        });
        if (order.status === 'delivered') {
            steps.push({
                key: 'delivered',
                label: 'Delivered',
                date: order.delivered_at,
                active: !!order.delivered_at,
            });
        }
    }

    // Every uploaded design, placed among the steps by the time it was uploaded.
    itemsNeedingDesign(order)
        .filter((item) => item.final_design_at)
        .sort((a, b) => new Date(a.final_design_at) - new Date(b.final_design_at))
        .forEach((item) => {
            const design = item.is_design ? item : order.purchase_items.find((i) => i.id === item.design_item_id);
            const time = new Date(item.final_design_at);
            const isAfter = (step) => step.active && step.date && new Date(step.date) > time;
            const next = steps.findIndex(isAfter);
            const position = next >= 0 ? next : steps.findLastIndex((step) => step.active) + 1;
            steps.splice(position, 0, {
                key: `design-${item.id}`,
                title: design?.design_number
                    ? t('orders.design.timelineNumber', { number: design.design_number })
                    : t('orders.design.timelineOwn'),
                detail: item.products?.title,
                date: item.final_design_at,
                user: item.final_design_by_user?.name,
                active: true,
            });
        });

    return (
        <div className="border rounded-md p-4 space-y-4" data-testid="order-status-timeline">
            <h3 className="font-medium">{t('orders.details.statusTimeline')}</h3>
            <div className="relative pt-2 ps-4">
                <div className="absolute top-0 bottom-0 w-0.5 bg-border -ms-2.5 start-4" />
                <div className="space-y-6">
                    {steps.map((step, index) => {
                        return (
                            <div key={step.key} className="relative flex flex-col gap-1">
                                <div className={`absolute w-3 h-3 rounded-full -ms-[21px] mt-1 start-0 ${step.active ? 'bg-primary ring-4 ring-primary/20' : 'bg-muted border-2 border-muted-foreground/30'}`} />

                                <div className="text-sm font-medium">
                                    {step.title ?? t(`orders.status${step.label}`, step.label)}
                                </div>
                                {step.detail && <div className="break-words text-xs text-muted-foreground">{step.detail}</div>}
                                {step.active && step.date && (
                                    <div className="text-xs text-muted-foreground flex items-center gap-1">
                                        <span>{formatOrderDate(step.date, i18n.language)}</span>
                                        {step.user && <span>• {t('orders.details.by', 'by')} {step.user}</span>}
                                    </div>
                                )}
                                {!step.active && (
                                    <div className="text-xs text-muted-foreground">{t('orders.statusPending', 'Pending')}</div>
                                )}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}
