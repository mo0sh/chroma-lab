import React, { useEffect, useRef } from 'react';
import { Pipette } from 'lucide-react';

interface ColorPickerControlProps {
  value: string;
  onChange: (hex: string) => void;
  onCommitColor?: (hex: string) => void;
  recentColors: string[];
  eyedropperActive?: boolean;
  onToggleEyedropper?: () => void;
}

export const ColorPickerControl: React.FC<ColorPickerControlProps> = ({
  value,
  onChange,
  onCommitColor,
  recentColors,
  eyedropperActive = false,
  onToggleEyedropper,
}) => {
  const normVal = value.toLowerCase();
  const commitTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
    };
  }, []);

  const scheduleCommit = (hex: string) => {
    if (!onCommitColor) return;
    if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
    commitTimerRef.current = window.setTimeout(() => {
      onCommitColor(hex);
      commitTimerRef.current = null;
    }, 600);
  };

  const commitImmediately = (hex: string) => {
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    onCommitColor?.(hex);
  };

  return (
    <div>
      <div className="color-picker-row">
        <input
          type="color"
          value={value}
          onChange={(e) => {
            const next = e.target.value;
            onChange(next);
            scheduleCommit(next);
          }}
          onBlur={(e) => commitImmediately(e.target.value)}
          title="Open color picker"
        />
        <span className="color-hex-badge">{value.toUpperCase()}</span>
        {onToggleEyedropper && (
          <button
            type="button"
            className={`btn xs icon-only ${eyedropperActive ? 'active' : ''}`}
            onClick={onToggleEyedropper}
            title="Capture color from image with Eyedropper"
          >
            <Pipette size={13} />
          </button>
        )}
      </div>

      {recentColors.length > 0 && (
        <div className="recent-colors-row">
          <span className="recent-colors-label">Recent</span>
          <div className="pen-swatches">
            {recentColors.map((hex) => (
              <button
                key={hex}
                type="button"
                className={`pen-swatch ${normVal === hex.toLowerCase() ? 'active' : ''}`}
                style={{ background: hex }}
                onClick={() => {
                  onChange(hex);
                  commitImmediately(hex);
                }}
                title={hex.toUpperCase()}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
