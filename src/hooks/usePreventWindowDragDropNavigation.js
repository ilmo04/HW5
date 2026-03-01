import { useEffect } from 'react';

const LOG_PREFIX = '[usePreventWindowDragDropNavigation]';

/**
 * Prevents the browser from navigating away or opening files when the user
 * drags and drops files anywhere on the window. Mount once at app root or Chat page.
 * Does NOT stopPropagation so that drop zones (e.g. Chat) can still receive the event.
 */
export function usePreventWindowDragDropNavigation() {
  useEffect(() => {
    const hasFiles = (e) => e.dataTransfer?.types?.includes?.('Files');
    const onDragover = (e) => {
      if (hasFiles(e)) {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
      }
    };
    const onDrop = (e) => {
      if (hasFiles(e)) {
        e.preventDefault();
        try {
          window.__chatapp_last_file_drop = Date.now();
        } catch (_) {}
        if (process.env.NODE_ENV === 'development') {
          console.log(`${LOG_PREFIX} drop prevented (window) — file drop must not navigate`);
        }
      }
    };
    const targets = [window, document];
    targets.forEach((target) => {
      target.addEventListener('dragover', onDragover, true);
      target.addEventListener('drop', onDrop, true);
    });
    return () => {
      targets.forEach((target) => {
        target.removeEventListener('dragover', onDragover, true);
        target.removeEventListener('drop', onDrop, true);
      });
    };
  }, []);
}
