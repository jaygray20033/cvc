import { type RefObject, useEffect } from 'react';

// Reobserve after a history update, tab activation or network recovery. The observer
// includes clipping by both the page viewport and any scrollable chat container.
export function useVisibleMessages(
  container: RefObject<HTMLElement>,
  snapshot: unknown,
  mark: (ids: string[]) => void,
) {
  useEffect(() => {
    const list = container.current;
    if (!snapshot || !list || typeof IntersectionObserver === 'undefined') return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (!active || document.hidden || !navigator.onLine) return;
      const ids = new Set<string>();
      for (const entry of entries) {
        const node = entry.target;
        if (
          !list.contains(node) ||
          !entry.isIntersecting ||
          !entry.intersectionRect.height ||
          !entry.intersectionRect.width
        )
          continue;
        const id = node.getAttribute('data-unread-message');
        if (id) ids.add(id);
        observer.unobserve(node);
      }
      const visible = Array.from(ids);
      for (let i = 0; i < visible.length; i += 100) mark(visible.slice(i, i + 100));
    });
    const observe = () => {
      observer.disconnect();
      if (!document.hidden && navigator.onLine)
        list.querySelectorAll('[data-unread-message]').forEach((node) => observer.observe(node));
    };
    observe();
    document.addEventListener('visibilitychange', observe);
    window.addEventListener('online', observe);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', observe);
      window.removeEventListener('online', observe);
      observer.disconnect();
    };
  }, [container, snapshot, mark]);
}
