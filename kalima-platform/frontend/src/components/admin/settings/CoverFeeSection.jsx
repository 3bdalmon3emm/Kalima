import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Palette } from 'lucide-react';
import axios from '@/api/axios';
import useApiMutation from '@/hooks/useApiMutation';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/** The fee for printing a booklet with the customer's own cover. */
export default function CoverFeeSection() {
    const { t } = useTranslation('admin');
    const { mutate, loading } = useApiMutation();
    const [saved, setSaved] = useState(null);
    const [value, setValue] = useState('');

    useEffect(() => {
        axios
            .get('/admin/general-settings')
            .then((res) => {
                const fee = String(Number(res.data?.data?.cover_change_fee ?? 0));
                setSaved(fee);
                setValue(fee);
            })
            .catch((error) => console.error('Failed to load the cover fee:', error));
    }, []);

    const fee = Number(value);
    const valid = value.trim() !== '' && Number.isFinite(fee) && fee >= 0;

    const save = async (e) => {
        e.preventDefault();
        if (!valid) return;
        try {
            await mutate({ endpoint: '/admin/general-settings/cover_change_fee', method: 'put', data: { cover_change_fee: fee } });
            setSaved(String(fee));
            setValue(String(fee));
        } catch {
            // The global error handler shows the message.
        }
    };

    return (
        <Card>
            <CardHeader>
                <CardTitle className="flex items-center gap-2" data-search-content={`${t('settings.coverFee.title', { lng: 'en' })} ${t('settings.coverFee.title', { lng: 'ar' })}`}>
                    <Palette className="h-5 w-5" />
                    {t('settings.coverFee.title')}
                </CardTitle>
                <CardDescription>{t('settings.coverFee.description')}</CardDescription>
            </CardHeader>
            <CardContent>
                <form onSubmit={save} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="space-y-2">
                        <Label htmlFor="cover-change-fee">{t('settings.coverFee.label')}</Label>
                        <Input
                            id="cover-change-fee"
                            type="number"
                            min="0"
                            step="any"
                            value={value}
                            disabled={saved === null || loading}
                            onChange={(e) => setValue(e.target.value)}
                            className="sm:w-48"
                            data-testid="cover-change-fee-input"
                        />
                    </div>
                    <Button type="submit" disabled={!valid || loading || saved === null || value === saved} data-testid="cover-change-fee-save">
                        {t('settings.coverFee.save')}
                    </Button>
                </form>
            </CardContent>
        </Card>
    );
}
