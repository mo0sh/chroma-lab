import React, { useEffect } from 'react';
import { AlertTriangle } from 'lucide-react';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Which button gets keyboard focus (Enter/Space). Use 'cancel' when confirming is destructive. */
  defaultFocus?: 'cancel' | 'confirm';
  /** 'notice' shows a single neutral OK button (an error notice): it calls onConfirm. */
  variant?: 'confirm' | 'notice';
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmModal: React.FC<ConfirmModalProps> = ({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  defaultFocus = 'confirm',
  variant = 'confirm',
  onConfirm,
  onCancel,
}) => {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  const notice = variant === 'notice';

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="modal-header">
          <AlertTriangle size={16} className="modal-warn-icon" />
          <h3>{title}</h3>
        </div>
        <p className="modal-body">{message}</p>
        <div className="modal-actions">
          {notice ? (
            <button className="btn primary" onClick={onConfirm} autoFocus>
              {confirmLabel ?? 'OK'}
            </button>
          ) : (
            <>
              <button className="btn" onClick={onCancel} autoFocus={defaultFocus === 'cancel'}>
                {cancelLabel}
              </button>
              <button className="btn danger-solid" onClick={onConfirm} autoFocus={defaultFocus === 'confirm'}>
                {confirmLabel ?? 'Delete'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
