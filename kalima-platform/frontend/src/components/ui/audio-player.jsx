import { useEffect, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { cn } from '@/lib/utils';

// Only one clip plays at a time across the page.
let playing = null;

const SPEEDS = [1, 1.25, 1.5, 2];

function clock(s) {
    if (!Number.isFinite(s) || s < 0) s = 0;
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, '0')}`;
}

// The platform's audio player: a play button, a seek bar, the time and the speed.
// Used everywhere a clip is shown (question, option explanation, recording, upload).
export default function AudioPlayer({ src, className, compact = false }) {
    const audio = useRef(null);
    const bar = useRef(null);
    const [on, setOn] = useState(false);
    const [time, setTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [speed, setSpeed] = useState(1);
    const [dragging, setDragging] = useState(false);

    useEffect(() => {
        setOn(false);
        setTime(0);
        setDuration(0);
    }, [src]);

    useEffect(() => () => {
        if (playing === audio.current) playing = null;
    }, []);

    const onMeta = () => {
        const a = audio.current;
        // Recordings made in the browser report no length until they are read to the end.
        if (!Number.isFinite(a.duration)) {
            const fix = () => {
                a.removeEventListener('timeupdate', fix);
                setDuration(a.duration);
                a.currentTime = 0;
            };
            a.addEventListener('timeupdate', fix);
            a.currentTime = 1e101;
            return;
        }
        setDuration(a.duration);
    };

    const toggle = () => {
        const a = audio.current;
        if (a.paused) {
            if (playing && playing !== a) playing.pause();
            playing = a;
            a.play().catch(() => {});
        } else {
            a.pause();
        }
    };

    const seekTo = (clientX) => {
        const a = audio.current;
        const r = bar.current.getBoundingClientRect();
        const rtl = getComputedStyle(bar.current).direction === 'rtl';
        const x = rtl ? r.right - clientX : clientX - r.left;
        const f = Math.min(1, Math.max(0, x / r.width));
        if (Number.isFinite(duration) && duration > 0) {
            a.currentTime = f * duration;
            setTime(a.currentTime);
        }
    };

    const nextSpeed = () => {
        const s = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
        audio.current.playbackRate = s;
        setSpeed(s);
    };

    const pct = duration > 0 ? Math.min(100, (time / duration) * 100) : 0;

    return (
        <div
            className={cn(
                'inline-flex w-full max-w-md items-center gap-3 rounded-full border bg-muted/60 shadow-sm select-none',
                compact ? 'h-10 ps-1 pe-3' : 'h-12 ps-1.5 pe-4',
                className,
            )}
        >
            <audio
                ref={audio}
                src={src}
                preload="metadata"
                controlsList="nodownload"
                onLoadedMetadata={onMeta}
                onTimeUpdate={(e) => !dragging && setTime(e.currentTarget.currentTime)}
                onPlay={() => setOn(true)}
                onPause={() => setOn(false)}
                onEnded={() => { setOn(false); setTime(0); if (audio.current) audio.current.currentTime = 0; }}
                className="hidden"
            />
            <button
                type="button"
                onClick={toggle}
                className={cn(
                    'flex shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow transition hover:scale-105 active:scale-95',
                    compact ? 'h-8 w-8' : 'h-9 w-9',
                )}
                aria-label={on ? 'Pause' : 'Play'}
            >
                {on ? <Pause className="no-flip h-4 w-4 fill-current" /> : <Play className="no-flip h-4 w-4 translate-x-px fill-current" />}
            </button>

            <div
                ref={bar}
                className="group relative flex h-6 flex-1 cursor-pointer items-center touch-none"
                onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); setDragging(true); seekTo(e.clientX); }}
                onPointerMove={(e) => dragging && seekTo(e.clientX)}
                onPointerUp={() => setDragging(false)}
                onPointerCancel={() => setDragging(false)}
            >
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/15">
                    <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
                </div>
                <div
                    className="absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 ltr:-translate-x-1/2 rtl:translate-x-1/2 rounded-full border-2 border-background bg-primary shadow transition-transform group-hover:scale-110"
                    style={{ insetInlineStart: `${pct}%` }}
                />
            </div>

            <span dir="ltr" className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {clock(time)} / {clock(duration)}
            </span>

            <button
                type="button"
                onClick={nextSpeed}
                className="shrink-0 rounded-full border bg-background px-2 py-0.5 text-xs font-semibold tabular-nums text-foreground/80 hover:bg-accent"
                title="Speed"
            >
                {speed}x
            </button>
        </div>
    );
}
