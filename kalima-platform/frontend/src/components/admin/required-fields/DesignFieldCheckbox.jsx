/* eslint-disable react/prop-types */
import { useTranslation } from 'react-i18next';
import { Checkbox } from '@/components/ui/checkbox';
import { FormControl, FormField, FormItem, FormLabel } from '@/components/ui/form';

/** "Design field": only an image can be one. */
export default function DesignFieldCheckbox({ form }) {
    const { t } = useTranslation('admin');
    if (form.watch('field_type') !== 'image') return null;
    return (
        <FormField
            control={form.control}
            name="is_design"
            render={({ field }) => (
                <FormItem className="flex flex-row items-start gap-3 rounded-lg border p-4">
                    <FormControl>
                        <Checkbox checked={!!field.value} onCheckedChange={(v) => field.onChange(v === true)} data-testid="requiredFields-is-design" />
                    </FormControl>
                    <div className="space-y-1">
                        <FormLabel>{t('requiredFields.fields.isDesign')}</FormLabel>
                        <p className="text-sm text-muted-foreground">{t('requiredFields.fields.isDesignHint')}</p>
                    </div>
                </FormItem>
            )}
        />
    );
}
