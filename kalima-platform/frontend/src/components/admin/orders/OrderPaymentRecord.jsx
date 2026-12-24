/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { formatCurrency, formatOrderDate } from '@/lib/storeUtils';

/** What was paid, what went back and why. */
export default function OrderPaymentRecord({ order }) {
    const { t, i18n } = useTranslation('admin');
    if (!order.paid_at) return null;
    const refunds = order.purchase_refunds || [];
    const paid = Number(order.paid_amount || 0);
    const net = paid - refunds.reduce((sum, r) => sum + Number(r.amount), 0);

    const changeText = (change) => {
        const name = change.number ? `${t('orders.design.number', { number: change.number })}: ${change.title}` : change.title;
        return t(`orders.refunds.changes.${change.type}`, { name });
    };

    return (
        <section className="space-y-3 rounded-md border p-4" data-testid="order-payment-record">
            <h3 className="font-medium">{t('orders.refunds.title')}</h3>
            <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                    <span className="text-muted-foreground">{t('orders.refunds.paid')}:</span>
                    <span>{formatCurrency(paid, t)}</span>
                </div>
                {refunds.map((refund) => {
                    const amount = Number(refund.amount);
                    return (
                        <div key={refund.id} className="space-y-1 rounded-md bg-muted/40 p-2" data-testid={`order-refund-${refund.id}`}>
                            <div className="flex justify-between font-medium">
                                <span>{t(amount < 0 ? 'orders.refunds.collected' : 'orders.refunds.refunded')}</span>
                                <span className={amount > 0 ? 'text-destructive' : ''} dir="ltr">
                                    {amount > 0 ? '-' : amount < 0 ? '+' : ''}{formatCurrency(Math.abs(amount), t)}
                                </span>
                            </div>
                            {(refund.changes || []).map((change, i) => (
                                <p key={i} className="text-xs">{changeText(change)}</p>
                            ))}
                            <p className="whitespace-pre-wrap break-words text-xs">{t('orders.refunds.reason')}: {refund.reason}</p>
                            <p className="text-xs text-muted-foreground">
                                {formatOrderDate(refund.created_at, i18n.language)}
                                {refund.created_by_user?.name && ` • ${t('orders.details.by')} ${refund.created_by_user.name}`}
                            </p>
                        </div>
                    );
                })}
                <div className="flex justify-between border-t pt-2 font-bold">
                    <span>{t('orders.refunds.net')}:</span>
                    <span data-testid="order-net-paid">{formatCurrency(net, t)}</span>
                </div>
            </div>
        </section>
    );
}
