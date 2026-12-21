import { ADMIN_GROUPS, type KycLevel, Role } from '@cvc/shared';
import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import { ApiClientError, apiRequest } from '@/lib/api-client';
import { syncLocaleForUser } from '@/lib/i18n';
import { disconnectRealtimeSocket } from '@/lib/realtime';

import { authApi, type MeSummary } from './api';
import { sessionStore } from './session-store';

export type KycSummaryStatus = 'NONE' | 'PENDING' | 'NEED_MORE' | 'APPROVED' | 'REJECTED';

export interface AuthContextValue {
  initialized: boolean;
  isAuthenticated: boolean;
  me: MeSummary | null;
  activeRole: Role | null;
  availableRoles: Role[];
  kycStatus: KycSummaryStatus;
  hasBankAccount: boolean;
  meetsKycLevel: (level: KycLevel) => boolean;
  establishSession: (accessToken: string, refreshToken?: string | null) => Promise<MeSummary>;
  switchRole: (role: Role) => Promise<void>;
  refreshIdentity: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const ADMIN_GROUP_SET = new Set<string>(ADMIN_GROUPS);

function extractPlatformRoles(rawRoles: string[]): Role[] {
  const valid = new Set<string>(Object.values(Role));
  return rawRoles.filter((r): r is Role => valid.has(r) && !ADMIN_GROUP_SET.has(r));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [retryIn, setRetryIn] = useState(0);
  const cancelWait = useRef<(() => void) | null>(null);
  const currentIdentity = useRef<string | null>(null);
  const generation = useRef(0);
  const resetIdentity = useCallback(() => {
    generation.current++;
    cancelWait.current?.();
    setRetryIn(0);
    currentIdentity.current = null;
    disconnectRealtimeSocket();
    client.clear();
    syncLocaleForUser();
  }, [client]);
  const [initialized, setInitialized] = useState(false);
  const [me, setMe] = useState<MeSummary | null>(null);
  const [kycStatus, setKycStatus] = useState<KycSummaryStatus>('NONE');
  const [hasBankAccount, setHasBankAccount] = useState(false);

  const loadIdentity = useCallback(async (): Promise<MeSummary | null> => {
    const seq = ++generation.current;
    cancelWait.current?.();
    setRetryIn(0);
    const hasAnyToken = Boolean(sessionStore.getAccessToken() || sessionStore.getRefreshToken());
    if (!hasAnyToken) {
      setMe(null);
      setKycStatus('NONE');
      setHasBankAccount(false);
      return null;
    }

    try {
      // Keep protected routes pending until the server verifies this identity.
      // Never replay the login, role change or other write that led here.
      let meData: MeSummary;
      for (;;) {
        try {
          meData = await authApi.getMe();
          break;
        } catch (error) {
          if (seq !== generation.current) return null;
          if (!(error instanceof ApiClientError) || error.status !== 429) throw error;
          let seconds = error.retryAfterSeconds ?? 60;
          setRetryIn(seconds);
          await new Promise<void>((resolve) => {
            const timer = window.setInterval(() => {
              setRetryIn(--seconds);
              if (seconds === 0) finish();
            }, 1000);
            function finish() {
              window.clearInterval(timer);
              cancelWait.current = null;
              resolve();
            }
            cancelWait.current = finish;
          });
          if (seq !== generation.current) return null;
        }
      }
      if (seq !== generation.current) return null;
      const identity = JSON.stringify([meData.id, meData.activeRole, meData.roles]);
      if (currentIdentity.current && currentIdentity.current !== identity) client.clear();
      currentIdentity.current = identity;
      setMe(meData);
      syncLocaleForUser(meData.id, meData.roles);

      const [kycRows, bankRows] = await Promise.all([
        apiRequest<Array<{ status: KycSummaryStatus }>>('/api/v1/me/kyc').catch(() => []),
        apiRequest<Array<{ id: string }>>('/api/v1/me/bank-accounts').catch(() => []),
      ]);
      if (seq !== generation.current) return null;
      const safeKycRows = Array.isArray(kycRows) ? kycRows : [];
      const approved = safeKycRows.find((r) => r.status === 'APPROVED');
      const latest = approved ?? safeKycRows[0];
      setKycStatus(latest?.status ?? 'NONE');
      setHasBankAccount(Array.isArray(bankRows) && bankRows.length > 0);
      return meData;
    } catch {
      if (seq !== generation.current) return null;
      sessionStore.clearAllTabs();
      setMe(null);
      setKycStatus('NONE');
      setHasBankAccount(false);
      return null;
    }
  }, [client]);

  useEffect(() => {
    // A discarded StrictMode mount can finish before the active session has loaded.
    let active = true;
    void loadIdentity().finally(() => {
      if (active) setInitialized(true);
    });
    const unsubscribe = sessionStore.subscribe(() => {
      if (!sessionStore.getAccessToken() && !sessionStore.getRefreshToken()) {
        resetIdentity();
        setMe(null);
        setKycStatus('NONE');
        setHasBankAccount(false);
      } else if (!sessionStore.getAccessToken() && sessionStore.getRefreshToken()) {
        // Another tab switched activeRole -> reload identity transparently.
        void loadIdentity();
      }
    });
    return () => {
      active = false;
      generation.current++;
      cancelWait.current?.();
      unsubscribe();
    };
  }, [loadIdentity, resetIdentity]);

  const establishSession = useCallback(
    async (accessToken: string, refreshToken?: string | null): Promise<MeSummary> => {
      sessionStore.setTokens(accessToken, refreshToken);
      const loaded = await loadIdentity();
      if (!loaded) {
        throw new Error('Failed to load session profile');
      }
      return loaded;
    },
    [loadIdentity],
  );

  const switchRole = useCallback(
    async (role: Role) => {
      const res = await authApi.switchActiveRole(role);
      sessionStore.broadcastRoleSwitch(res.activeRole, res.accessToken);
      await loadIdentity();
    },
    [loadIdentity],
  );

  const signOut = useCallback(async () => {
    const rt = sessionStore.getRefreshToken();
    try {
      if (sessionStore.getAccessToken() || rt) {
        await authApi.logout(rt);
      }
    } catch {
      // Ignore network/expired errors during logout; always clear local tokens.
    } finally {
      sessionStore.clearAllTabs();
      setMe(null);
      setKycStatus('NONE');
      setHasBankAccount(false);
    }
  }, []);

  const meetsKycLevel = useCallback(
    (level: KycLevel): boolean => {
      if (kycStatus !== 'APPROVED') return false;
      if (level === 'FULL') return hasBankAccount;
      return true;
    },
    [hasBankAccount, kycStatus],
  );

  const availableRoles = useMemo(() => extractPlatformRoles(me?.roles ?? []), [me]);
  const activeRole = (me?.activeRole as Role | undefined) ?? null;

  const value = useMemo<AuthContextValue>(
    () => ({
      initialized,
      isAuthenticated: Boolean(me),
      me,
      activeRole,
      availableRoles,
      kycStatus,
      hasBankAccount,
      meetsKycLevel,
      establishSession,
      switchRole,
      refreshIdentity: async () => {
        await loadIdentity();
      },
      signOut,
    }),
    [
      activeRole,
      availableRoles,
      establishSession,
      hasBankAccount,
      initialized,
      kycStatus,
      loadIdentity,
      me,
      meetsKycLevel,
      signOut,
      switchRole,
    ],
  );

  return (
    <AuthContext.Provider value={value}>
      {retryIn > 0 && (
        <div
          role="status"
          className="fixed inset-x-0 top-0 z-50 border-b border-line bg-surface p-4 text-center text-sm text-ink shadow-card"
        >
          {t('errors.sessionBusy', { seconds: retryIn })}
        </div>
      )}
      {(initialized || !retryIn) && children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
