import axios from '@/api/axios';

/** Downloads the finished design of an order item. */
export async function downloadFinalDesign(orderId, itemId, name) {
    const res = await axios.get(`/purchases/${orderId}/items/${itemId}/final-design`, { responseType: 'blob' });
    const url = URL.createObjectURL(res.data);
    const link = document.createElement('a');
    link.href = url;
    link.download = name || 'design';
    document.body.appendChild(link);
    link.click();
    link.remove();
    // Safari still reads the URL just after the click.
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
