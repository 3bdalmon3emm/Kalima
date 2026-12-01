import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Copy } from 'lucide-react';

// The question's code; a click copies it so the student can send it to the
// admins when something is wrong with the question. Copying goes through the
// clipboard API, which fires no "copy" event, so the exam's copy guard does
// not count it as a cheating attempt.
export default function QuestionSerial({ serial, className = '' }) {
    const { t } = useTranslation('exams');
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(serial);
            toast.success(t('take.serialCopied'));
        } catch {
            toast.info(t('take.serialCopyFailed', { serial }));
        }
    };
    return (
        <button
            type="button"
            onClick={copy}
            title={t('take.serialHint')}
            className={`flex items-center gap-1.5 whitespace-nowrap rounded-md border bg-background px-2 text-xs hover:bg-muted ${className}`}
        >
            <span className="text-muted-foreground">{t('take.serial')}</span>
            <span className="font-mono font-bold tracking-wider" dir="ltr">{serial}</span>
            <Copy className="h-3 w-3 text-muted-foreground" />
        </button>
    );
}
