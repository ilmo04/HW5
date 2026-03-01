import { useState } from 'react';
import Modal from './Modal';
import './ToolCards.css';

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'image.png';
  a.click();
  URL.revokeObjectURL(url);
}

function toBase64String(image_base64) {
  if (!image_base64) return null;
  if (typeof image_base64 === 'string') return image_base64;
  if (Array.isArray(image_base64)) {
    const bytes = new Uint8Array(image_base64);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary);
  }
  if (image_base64?.data && Array.isArray(image_base64.data)) {
    return toBase64String(image_base64.data);
  }
  return null;
}

export default function ImageCard({ image_base64, mime_type, alt_text, prompt, onEnlarge }) {
  const [modalOpen, setModalOpen] = useState(false);
  const b64 = toBase64String(image_base64);
  const src = b64 ? `data:${mime_type || 'image/png'};base64,${b64}` : null;

  const handleDownload = () => {
    if (!b64) return;
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: mime_type || 'image/png' });
    downloadBlob(blob, 'image.png');
  };

  const handleEnlarge = () => {
    if (onEnlarge) onEnlarge({ type: 'image', src, alt_text, onDownload: handleDownload });
    else setModalOpen(true);
  };

  if (!src) return null;

  return (
    <>
      <div className="tool-card glass-card image-card">
        <div className="tool-card-body">
          <button type="button" className="image-card-preview" onClick={handleEnlarge}>
            <img src={src} alt={alt_text || prompt || 'Generated'} />
          </button>
          {(alt_text || prompt) && (
            <p className="tool-card-caption">{alt_text || prompt}</p>
          )}
          <div className="tool-card-actions">
            <button type="button" className="tool-card-btn" onClick={handleEnlarge}>
              Enlarge
            </button>
            <button type="button" className="tool-card-btn" onClick={handleDownload}>
              Download
            </button>
          </div>
        </div>
      </div>
      {modalOpen && (
        <Modal onClose={() => setModalOpen(false)}>
          <img src={src} alt={alt_text || 'Generated'} style={{ maxWidth: '100%', display: 'block' }} />
          <button type="button" className="tool-card-btn" onClick={handleDownload} style={{ marginTop: '1rem' }}>
            Download
          </button>
        </Modal>
      )}
    </>
  );
}
