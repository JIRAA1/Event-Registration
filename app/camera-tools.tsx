'use client';

import { useState, useEffect } from 'react';
import { Flashlight, SwitchCamera } from 'lucide-react';

export function CameraTools({ reader, swap }: { reader: string; swap: () => void }) {
  const [track, setTrack] = useState<MediaStreamTrack>();
  const [lit, setLit] = useState(false);
  const [many, setMany] = useState(false);
  const [error, fail] = useState('');
  useEffect(() => {
    let alive = true;
    void navigator.mediaDevices
      ?.enumerateDevices()
      .then((devices) => {
        if (alive) setMany(devices.filter((d) => d.kind === 'videoinput').length > 1);
      })
      .catch(() => {});
    const video = document.getElementById(reader);
    const find = () => {
      const stream = video?.querySelector('video')?.srcObject as MediaStream | null;
      const t = stream?.getVideoTracks?.()[0];
      if (t && (t.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean })?.torch) setTrack(t);
    };
    find();
    video?.addEventListener('playing', find, true);
    return () => {
      alive = false;
      video?.removeEventListener('playing', find, true);
    };
  }, [reader]);
  if (!many && !track) return null;
  return (
    <div className="ep-camera-tools">
      {track && (
        <button
          type="button"
          className="action-secondary"
          aria-pressed={lit}
          onClick={async () => {
            try {
              await track.applyConstraints({ advanced: [{ torch: !lit } as MediaTrackConstraintSet] });
              setLit(!lit);
              fail('');
            } catch {
              fail('กล้องนี้เปิดไฟไม่ได้');
            }
          }}
        >
          <Flashlight size={16} />
          {lit ? 'ปิดไฟ' : 'เปิดไฟ'}
        </button>
      )}
      {many && (
        <button type="button" className="action-secondary" onClick={swap}>
          <SwitchCamera size={17} /> สลับกล้อง
        </button>
      )}
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
