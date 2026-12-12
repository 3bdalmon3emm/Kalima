import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ImagePlus, Mic, Music, RotateCcw, Square, Trash2, Upload, X } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import LoadingSpinner from '@/components/ui/loading-spinner';
import { translateBackendMessage } from '@/lib/utils';
import { mediaUrl, uploadMedia } from './api';
import AudioPlayer from '@/components/ui/audio-player';

// Recorder types in order of preference; the server takes the plain type
// (without ";codecs=..."), so the file is named and typed from it.
const RECORD_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus', 'audio/ogg'];
const EXT = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' };
const pickType = () => RECORD_TYPES.find((type) => window.MediaRecorder?.isTypeSupported?.(type)) || '';
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// Uploads one image or audio file to the bank and keeps { id, url }.
// `recordable` (audio only) also lets the user record from the microphone:
// record, listen, delete and record again as often as they like; only the
// take they save is uploaded.
export default function MediaField({ kind = 'image', bankId, value, onChange, compact = false, recordable = false }) {
    const { t } = useTranslation('questionBank');
    const inputRef = useRef(null);
    const [uploading, setUploading] = useState(false);
    const [recording, setRecording] = useState(false);
    const [seconds, setSeconds] = useState(0);
    const [take, setTake] = useState(null); // { file, url } of a recording not saved yet
    const recorderRef = useRef(null);
    const streamRef = useRef(null);
    const timerRef = useRef(null);

    const stopStream = () => {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        clearInterval(timerRef.current);
    };
    // Leaving the page mid-recording frees the microphone.
    useEffect(() => () => {
        if (recorderRef.current?.state === 'recording') {
            recorderRef.current.onstop = null;
            recorderRef.current.stop();
        }
        stopStream();
    }, []);
    useEffect(() => () => { if (take) URL.revokeObjectURL(take.url); }, [take]);

    const upload = async (file) => {
        if (!file) return;
        setUploading(true);
        try {
            onChange(await uploadMedia(file, bankId));
            setTake(null);
        } catch (err) {
            toast.error(translateBackendMessage(err.response?.data?.message) || t('media.uploadError'));
        } finally {
            setUploading(false);
            if (inputRef.current) inputRef.current.value = '';
        }
    };

    const startRecording = async () => {
        if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            toast.error(t('media.unsupported'));
            return;
        }
        let stream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            toast.error(t('media.micError'));
            return;
        }
        streamRef.current = stream;
        const preferred = pickType();
        const recorder = preferred ? new MediaRecorder(stream, { mimeType: preferred }) : new MediaRecorder(stream);
        const chunks = [];
        recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
        recorder.onstop = () => {
            stopStream();
            setRecording(false);
            const type = (recorder.mimeType || preferred || 'audio/webm').split(';')[0];
            const blob = new Blob(chunks, { type });
            if (!blob.size) return;
            const file = new File([blob], `explanation-${Date.now()}.${EXT[type] || 'webm'}`, { type });
            setTake({ file, url: URL.createObjectURL(blob) });
        };
        recorderRef.current = recorder;
        setTake(null);
        setSeconds(0);
        timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
        recorder.start();
        setRecording(true);
    };
    const stopRecording = () => recorderRef.current?.state === 'recording' && recorderRef.current.stop();

    const Icon = kind === 'image' ? ImagePlus : Music;
    const label = kind === 'image' ? t('media.addImage') : t('media.addAudio');
    const canRecord = recordable && kind === 'audio';

    const removeButton = (onClick, title) => (
        <Button type="button" size="icon" variant="destructive" className="absolute -top-2 -end-2 h-6 w-6 rounded-full" onClick={onClick} title={title}>
            <X className="h-3 w-3" />
        </Button>
    );

    let body;
    if (value) {
        body = (
            <div className="relative inline-block max-w-full">
                {kind === 'image' ? (
                    <img src={mediaUrl(value.url)} alt="" className={compact ? 'max-h-24 rounded border' : 'max-h-56 rounded border'} />
                ) : (
                    <AudioPlayer src={mediaUrl(value.url)} className="w-[min(28rem,80vw)]" />
                )}
                {removeButton(() => onChange(null), t('media.remove'))}
            </div>
        );
    } else if (canRecord && recording) {
        body = (
            <div className="flex flex-wrap items-center gap-2">
                <span className="flex items-center gap-1.5 text-sm text-destructive tabular-nums">
                    <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-destructive" />{clock(seconds)}
                </span>
                <Button type="button" size="sm" variant="destructive" onClick={stopRecording}>
                    <Square className="h-4 w-4" />{t('media.stop')}
                </Button>
            </div>
        );
    } else if (canRecord && take) {
        body = (
            <div className="flex flex-wrap items-center gap-2">
                <AudioPlayer src={take.url} className="min-w-[16rem] flex-1" />
                <Button type="button" size="sm" disabled={uploading} onClick={() => upload(take.file)}>
                    {uploading ? <LoadingSpinner className="h-4 w-4" /> : <Check className="h-4 w-4" />}{t('media.use')}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={startRecording}>
                    <RotateCcw className="h-4 w-4" />{t('media.retake')}
                </Button>
                <Button type="button" size="icon" variant="ghost" disabled={uploading} onClick={() => setTake(null)} title={t('media.discard')}>
                    <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
            </div>
        );
    } else if (canRecord) {
        body = (
            <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={startRecording}>
                    <Mic className="h-4 w-4" />{t('media.record')}
                </Button>
                <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => inputRef.current?.click()}>
                    {uploading ? <LoadingSpinner className="h-4 w-4" /> : <Upload className="h-4 w-4" />}{t('media.upload')}
                </Button>
            </div>
        );
    } else {
        body = (
            <Button type="button" variant="outline" size={compact ? 'sm' : 'default'} disabled={uploading} onClick={() => inputRef.current?.click()}>
                {uploading ? <LoadingSpinner className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                {!compact && label}
            </Button>
        );
    }

    return (
        <div className="space-y-2">
            {body}
            <input
                ref={inputRef}
                type="file"
                accept={kind === 'image' ? 'image/*' : 'audio/*'}
                className="hidden"
                onChange={(e) => upload(e.target.files?.[0])}
            />
        </div>
    );
}
