import { useCallback } from 'react';
import { useLocation } from 'react-router-dom';

// The target may mount after the query and its tab have both finished opening.
export function useNoticeTarget(key: 'option' | 'clarification', visible = true) {
  const location = useLocation();
  const id = new URLSearchParams(location.search).get(key);
  const routeKey = location.key;
  const focus = useCallback(
    (node: HTMLElement | null) => {
      if (!node || !visible || !routeKey) return;
      node.focus({ preventScroll: true });
      node.scrollIntoView?.({ block: 'center', inline: 'center' });
    },
    [visible, routeKey],
  );
  return (value?: string) =>
    id && value === id ? { ref: focus, tabIndex: -1, 'data-notice-target': true } : {};
}
