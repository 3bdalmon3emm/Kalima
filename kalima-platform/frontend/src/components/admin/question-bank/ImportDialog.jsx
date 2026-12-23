import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, FileSpreadsheet, FileArchive, XCircle } from 'lucide-react';
import axios from '@/api/axios';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { qb, qbGet, qbSend } from './api';
import { showError } from './BankDialogs';

// Questions from the Excel template: pick the file (and the ZIP of pictures
// and sounds), see what will be imported and every problem by row, then
// import the rows that are ready while a bar shows the progress.

const MAX_MB = 400;

function IssueLine({ issue }) {
    const { t } = useTranslation('questionBank');
    const where = issue.sheet === 'file'
        ? t('import.where.file')
        : t(issue.sheet === 'matching' ? 'import.where.matching' : 'import.where.questions', { row: issue.row });
    return (
        <li className={`flex gap-2 text-sm ${issue.warning ? 'text-amber-700 dark:text-amber-400' : 'text-destructive'}`}>
            {issue.warning ? <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" /> : <XCircle className="h-4 w-4 mt-0.5 shrink-0" />}
            <span><span className="font-medium">{where}:</span> {t(`import.issues.${issue.code}`, { ...issue.params, defaultValue: issue.params?.message || issue.code })}</span>
        </li>
    );
}

export default function ImportDialog({ open, folderId, bankId, onClose, onImported }) {
    const { t } = useTranslation('questionBank');
    const [sheet, setSheet] = useState(null);
    const [zip, setZip] = useState(null);
    const [busy, setBusy] = useState(false);
    const [report, setReport] = useState(null);
    const [sent, setSent] = useState(0); // percent of the file sent for the check
    const [job, setJob] = useState(null); // status while importing
    const timer = useRef(null);

    const reset = () => {
        setSheet(null); setZip(null); setReport(null); setJob(null); setBusy(false);
        clearInterval(timer.current);
    };
    useEffect(() => () => clearInterval(timer.current), []);

    // While the file is sent, checked or imported the page stays: closing or reloading asks first.
    const importing = job?.status === 'importing' || busy;
    useEffect(() => {
        if (!importing) return undefined;
        const stay = (e) => { e.preventDefault(); e.returnValue = ''; };
        window.addEventListener('beforeunload', stay);
        return () => window.removeEventListener('beforeunload', stay);
    }, [importing]);

    const close = () => {
        if (importing) return;
        if (report && !job) qbSend('delete', `/imports/${report.job_id}`).catch(() => {});
        reset();
        onClose();
    };

    // The template with this bank's categories in its lists.
    const downloadTemplate = async () => {
        try {
            const res = await axios.get(qb(`/banks/${bankId}/import-template`), { responseType: 'blob' });
            const url = URL.createObjectURL(res.data);
            const a = document.createElement('a');
            a.href = url;
            a.download = t('import.templateFile');
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        } catch (err) {
            showError(err, t('import.templateFailed'));
        }
    };

    const check = async () => {
        const size = (sheet?.size || 0) + (zip?.size || 0);
        if (size > MAX_MB * 1024 * 1024) {
            toast.error(t('import.tooBig', { mb: MAX_MB }));
            return;
        }
        setBusy(true);
        setSent(0);
        try {
            const form = new FormData();
            form.append('file', sheet);
            if (zip) form.append('zip', zip);
            const res = await axios.post(qb(`/folders/${folderId}/import/check`), form, {
                timeout: 0,
                onUploadProgress: (e) => e.total && setSent(Math.round((e.loaded / e.total) * 100)),
            });
            setReport(res.data.data);
        } catch (err) {
            showError(err, t('import.checkFailed'));
        } finally {
            setBusy(false);
        }
    };

    const start = async () => {
        setBusy(true);
        try {
            const res = await qbSend('post', `/imports/${report.job_id}/start`);
            setJob(res.data);
            timer.current = setInterval(async () => {
                try {
                    const s = await qbGet(`/imports/${report.job_id}`);
                    setJob(s);
                    if (s.status === 'done' || s.status === 'failed') {
                        clearInterval(timer.current);
                        setBusy(false);
                        if (s.status === 'done') {
                            toast.success(t('import.done', { count: s.imported }));
                            onImported();
                        }
                    }
                } catch (err) {
                    clearInterval(timer.current);
                    setBusy(false);
                    showError(err, t('import.failed'));
                }
            }, 1000);
        } catch (err) {
            setBusy(false);
            showError(err, t('import.failed'));
        }
    };

    const errors = report?.issues.filter((i) => !i.warning) ?? [];
    // Questions already in the folder whose answer in the file is different.
    const isDiffers = (i) => i.code.startsWith('answer_differs');
    const differs = report?.issues.filter(isDiffers) ?? [];
    const warnings = report?.issues.filter((i) => i.warning && !isDiffers(i)) ?? [];
    const percent = job?.progress?.total ? Math.round((job.progress.done / job.progress.total) * 100) : 0;

    return (
        <Dialog open={open} onOpenChange={(v) => !v && close()}>
            <DialogContent
                className="sm:max-w-2xl max-h-[90vh] overflow-y-auto"
                showCloseButton={!importing}
                onInteractOutside={(e) => importing && e.preventDefault()}
                onEscapeKeyDown={(e) => importing && e.preventDefault()}
            >
                <DialogHeader>
                    <DialogTitle>{t('import.title')}</DialogTitle>
                    <DialogDescription>{t('import.description')}</DialogDescription>
                </DialogHeader>

                {!report && (
                    <div className="space-y-3">
                        <button type="button" onClick={downloadTemplate} className="text-sm text-primary underline">{t('import.template')}</button>
                        <p className="text-xs text-muted-foreground">{t('import.templateHint')}</p>
                        <label className="flex items-center gap-3 rounded-lg border border-dashed p-3 cursor-pointer hover:bg-muted/50">
                            <FileSpreadsheet className="h-5 w-5 text-green-700 shrink-0" />
                            <span className="text-sm flex-1">{sheet ? sheet.name : t('import.pickSheet')}</span>
                            <input type="file" accept=".xlsx" className="hidden" onChange={(e) => setSheet(e.target.files?.[0] || null)} />
                        </label>
                        <label className="flex items-center gap-3 rounded-lg border border-dashed p-3 cursor-pointer hover:bg-muted/50">
                            <FileArchive className="h-5 w-5 text-amber-700 shrink-0" />
                            <span className="text-sm flex-1">{zip ? zip.name : t('import.pickZip')}</span>
                            {zip && <Button type="button" variant="ghost" size="sm" onClick={(e) => { e.preventDefault(); setZip(null); }}>{t('common.delete')}</Button>}
                            <input type="file" accept=".zip" className="hidden" onChange={(e) => setZip(e.target.files?.[0] || null)} />
                        </label>
                        <p className="text-xs text-muted-foreground">{t('import.zipHint')}</p>
                        {busy && (
                            <div className="space-y-2">
                                <Progress value={sent} />
                                <p className="text-xs text-muted-foreground text-center">
                                    {sent < 100 ? t('import.sending', { percent: sent }) : t('import.checking')}
                                </p>
                            </div>
                        )}
                    </div>
                )}

                {report && !job && (
                    <div className="space-y-3">
                        <div className="grid grid-cols-2 gap-2 text-center">
                            <div className="rounded-lg bg-green-50 dark:bg-green-950/40 p-3">
                                <div className="text-2xl font-bold text-green-700 dark:text-green-400">{report.ready}</div>
                                <div className="text-xs">{t('import.ready')}</div>
                            </div>
                            <div className={`rounded-lg p-3 ${report.failed_rows ? 'bg-red-50 dark:bg-red-950/40' : 'bg-muted'}`}>
                                <div className={`text-2xl font-bold ${report.failed_rows ? 'text-destructive' : ''}`}>{report.failed_rows}</div>
                                <div className="text-xs">{t('import.failedRows')}</div>
                            </div>
                        </div>
                        {report.already > 0 && (
                            <p className="text-sm rounded-lg bg-muted p-2">{t('import.already', { count: report.already })}</p>
                        )}
                        {report.new_categories.length > 0 && (
                            <p className="text-sm"><span className="font-medium">{t('import.newCategories')}</span> {report.new_categories.join('، ')}</p>
                        )}
                        {errors.length > 0 && (
                            <div className="rounded-lg border p-3 space-y-2">
                                <p className="text-sm font-medium">{t('import.errorsTitle')}</p>
                                <ul className="space-y-1.5">{errors.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                            </div>
                        )}
                        {warnings.length > 0 && (
                            <div className="rounded-lg border p-3 space-y-2">
                                <p className="text-sm font-medium">{t('import.warningsTitle')}</p>
                                <ul className="space-y-1.5">{warnings.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                            </div>
                        )}
                        {differs.length > 0 && (
                            <div className="rounded-lg border border-amber-500/60 p-3 space-y-2">
                                <p className="text-sm font-medium">{t('import.differsTitle')}</p>
                                <ul className="space-y-1.5">{differs.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                                <p className="text-xs text-muted-foreground">{t('import.differsHint')}</p>
                            </div>
                        )}
                        {report.failed_rows > 0 && report.ready > 0 && <p className="text-xs text-muted-foreground">{t('import.partialHint')}</p>}
                        {!report.ready && report.already > 0 && !report.failed_rows && <p className="text-sm font-medium">{t('import.nothingNew')}</p>}
                    </div>
                )}

                {job && (
                    <div className="space-y-3 py-2">
                        {job.status === 'importing' && (
                            <>
                                <p className="text-sm">{t('import.importing')}</p>
                                <Progress value={percent} />
                                <p className="text-xs text-muted-foreground text-center">
                                    {percent}% · {t('import.progressCount', { done: job.progress?.done ?? 0, total: job.progress?.total ?? 0 })}
                                </p>
                                <p className="text-sm font-medium text-amber-700 dark:text-amber-400 text-center">{t('import.stayHere')}</p>
                            </>
                        )}
                        {job.status === 'done' && (
                            <div className="space-y-3">
                                <p className="flex items-center gap-2 text-green-700 dark:text-green-400 font-medium"><CheckCircle2 className="h-5 w-5" />{t('import.done', { count: job.imported })}</p>
                                {job.already > 0 && <p className="text-sm">{t('import.alreadySkipped', { count: job.already })}</p>}
                                {differs.length > 0 && (
                                    <div className="rounded-lg border border-amber-500/60 p-3 space-y-2">
                                        <p className="text-sm font-medium">{t('import.differsTitle')}</p>
                                        <ul className="space-y-1.5">{differs.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                                        <p className="text-xs text-muted-foreground">{t('import.differsHint')}</p>
                                    </div>
                                )}
                                {report.failed_rows > 0 && (
                                    <div className="rounded-lg border p-3 space-y-2">
                                        <p className="text-sm font-medium text-destructive">{t('import.skipped', { count: report.failed_rows })}</p>
                                        <ul className="space-y-1.5">{errors.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                                    </div>
                                )}
                                {report.new_categories.length > 0 && (
                                    <p className="text-sm"><span className="font-medium">{t('import.createdCategories')}</span> {report.new_categories.join('، ')}</p>
                                )}
                                {warnings.length > 0 && (
                                    <div className="rounded-lg border p-3 space-y-2">
                                        <p className="text-sm font-medium">{t('import.warningsTitle')}</p>
                                        <ul className="space-y-1.5">{warnings.map((i, k) => <IssueLine key={k} issue={i} />)}</ul>
                                    </div>
                                )}
                            </div>
                        )}
                        {job.status === 'failed' && (
                            <p className="flex items-center gap-2 text-destructive"><XCircle className="h-5 w-5" />{t('import.failedNothing')}</p>
                        )}
                    </div>
                )}

                <DialogFooter className="gap-2">
                    {!report && (
                        <>
                            <Button variant="outline" onClick={close} disabled={busy}>{t('common.cancel')}</Button>
                            <Button onClick={check} disabled={!sheet || busy}>{busy ? t('import.checking') : t('import.check')}</Button>
                        </>
                    )}
                    {report && !job && (
                        <>
                            <Button variant="outline" onClick={() => { qbSend('delete', `/imports/${report.job_id}`).catch(() => {}); reset(); }}>{t('import.another')}</Button>
                            {report.ready > 0 ? <Button onClick={start} disabled={busy}>
                                {report.failed_rows ? t('import.startReady', { count: report.ready }) : t('import.start', { count: report.ready })}
                            </Button> : <Button onClick={close}>{t('import.close')}</Button>}
                        </>
                    )}
                    {job && job.status !== 'importing' && <Button onClick={close}>{t('import.close')}</Button>}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
