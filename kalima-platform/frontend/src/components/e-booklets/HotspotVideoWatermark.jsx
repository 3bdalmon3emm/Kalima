/* eslint-disable react/prop-types */

/** The book owner's name drifting over a hotspot video. */
export default function HotspotVideoWatermark({ name }) {
    if (!name) return null;
    return (
        <div className="e-booklet-video-watermark" aria-hidden="true" data-testid="hotspot-video-watermark">
            <span dir="rtl">أ/ {name}</span>
        </div>
    );
}
