/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form';
import { Switch } from '@/components/ui/switch';

/** Marks a product as a design the customer orders from us. */
export default function DesignProductSwitch({ control, testId }) {
    const { t } = useTranslation('admin');
    return (
        <FormField
            control={control}
            name="is_design_product"
            render={({ field }) => (
                <FormItem className="flex items-center justify-between gap-4 rounded-lg border p-3">
                    <div className="space-y-1">
                        <FormLabel>{t('products.form.isDesignProduct')}</FormLabel>
                        <p className="text-xs text-muted-foreground">{t('products.form.isDesignProductHint')}</p>
                    </div>
                    <FormControl>
                        <Switch checked={!!field.value} onCheckedChange={field.onChange} data-testid={testId} />
                    </FormControl>
                </FormItem>
            )}
        />
    );
}
