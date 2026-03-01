import { useEffect } from 'react';
import './Modal.css';

export default function Modal({ children, onClose, fullScreen }) {
  useEffect(() => {
    const handleEsc = (e) => { if (e.key === 'Escape') onClose?.(); };
    document.addEventListener('keydown', handleEsc);
    return () => document.removeEventListener('keydown', handleEsc);
  }, [onClose]);

  return (
    <div
      className="glass-modal-overlay"
      role="dialog"
      aria-modal="true"
      onClick={(e) => e.target === e.currentTarget && onClose?.()}
    >
      <div className={`glass-modal-content${fullScreen ? ' glass-modal-content--fullscreen' : ''}`} onClick={(e) => e.stopPropagation()}>
        {children}
        <button type="button" className="glass-modal-close" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
    </div>
  );
}
