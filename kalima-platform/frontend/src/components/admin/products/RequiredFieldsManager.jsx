import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { X, PlusCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from '@/components/ui/table';

export default function RequiredFieldsManager({ product, fieldDefinitions, onAttach, onDetach, onToggleRequired, onLoadDefinitions, loading }) {
    const { t, i18n } = useTranslation('admin');
    const [selectedDefId, setSelectedDefId] = useState('');
    const [isRequired, setIsRequired] = useState(true);

    // Load definitions on mount
    useEffect(() => {
        onLoadDefinitions?.();
    }, [onLoadDefinitions]);

    const attachedFields = product?.product_required_fields ?? [];
    const attachedDefIds = attachedFields.map(f => f.field_definition_id);

    // Only show definitions not already attached
    const availableDefinitions = fieldDefinitions.filter(def => !attachedDefIds.includes(def.id));

    const handleAttach = () => {
        if (!selectedDefId) return;
        onAttach([{ field_definition_id: parseInt(selectedDefId), is_required: isRequired }]);
        setSelectedDefId('');
        setIsRequired(true);
    };

    return (
        <div className="space-y-4" data-testid="required-fields-manager">
            {/* Attached fields table */}
            {attachedFields.length === 0 ? (
                <p className="text-sm text-muted-foreground">{t('products.detail.noRequiredFields')}</p>
            ) : (
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>{t('products.detail.fieldLabel')}</TableHead>
                            <TableHead>{t('products.detail.fieldType')}</TableHead>
                            <TableHead>{t('products.detail.fieldRequired')}</TableHead>
                            <TableHead actions><span className="sr-only">{t('common.actions', 'Actions')}</span></TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {[...attachedFields].sort((a, b) => a.id - b.id).map((field) => (
                            <TableRow key={field.id} data-testid={`required-field-row-${field.id}`}>
                                <TableCell truncate className="font-medium" title={field.required_field_definitions?.label}>
                                    {field.required_field_definitions?.label}
                                </TableCell>
                                <TableCell status>
                                    <Badge variant="outline">
                                        {field.required_field_definitions?.field_type}
                                    </Badge>
                                </TableCell>
                                <TableCell status>
                                    <div className="flex items-center gap-2">
                                        <Switch
                                            checked={!!field.is_required}
                                            disabled={loading}
                                            onCheckedChange={(checked) => onToggleRequired(field.id, checked)}
                                            aria-label={t('products.detail.toggleRequiredStatus')}
                                            data-testid={`required-field-toggle-${field.id}`}
                                        />
                                        <span className="text-sm">{field.is_required ? t('products.detail.fieldRequired') : t('products.detail.fieldOptional')}</span>
                                    </div>
                                </TableCell>
                                <TableCell actions>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        disabled={loading}
                                        onClick={() => onDetach(field.field_definition_id)}
                                         className="h-7 w-7 text-destructive hover:text-destructive hover:bg-destructive/10"
                                         title={t('products.detail.detachField', 'Detach field')}
                                         data-testid={`required-field-detach-${field.id}`}
                                     >
                                        <X className="h-4 w-4" />
                                    </Button>
                                </TableCell>
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}

            {/* Attach picker */}
            {availableDefinitions.length > 0 && (
                <div className="flex flex-wrap items-center gap-3">
                    <Select dir={i18n.dir()} value={selectedDefId} onValueChange={setSelectedDefId}>
                        <SelectTrigger className="min-w-48 flex-1" data-testid="required-fields-manager-select">
                            <SelectValue placeholder={t('products.detail.selectField')} />
                        </SelectTrigger>
                        <SelectContent>
                            {availableDefinitions.map((def) => (
                                <SelectItem key={def.id} value={def.id.toString()}>
                                    {def.label} ({def.field_type})
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                    <label className="flex items-center gap-2 text-sm">
                        <Switch checked={isRequired} onCheckedChange={setIsRequired} data-testid="required-fields-manager-required" />
                        {isRequired ? t('products.detail.fieldRequired') : t('products.detail.fieldOptional')}
                    </label>
                    <Button
                        type="button"
                        size="sm"
                        disabled={!selectedDefId || loading}
                        onClick={handleAttach}
                        data-testid="required-fields-manager-attach-button"
                    >
                        <PlusCircle className="me-2 h-4 w-4" />
                        {t('products.detail.attachField')}
                    </Button>
                </div>
            )}
        </div>
    );
}
