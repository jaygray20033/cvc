import { ADMIN_GROUPS, type KycLevel, Role } from '@cvc/shared';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

import { apiRequest } from '@/lib/api-client';
import { syncLocaleForUser } from '@/lib/i18n';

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
  const [initialized, setInitialized] = useState(false);
  const [me, setMe] = useState<MeSummary | null>(null);
  const [kycStatus, setKycStatus] = useState<KycSummaryStatus>('NONE');
  const [hasBankAccount, setHasBankAccount] = useState(false);

  const loadIdentity = useCallback(async (): Promise<MeSummary | null> => {
    const hasAnyToken = Boolean(sessionStore.getAccessToken() || sessionStore.getRefreshToken());
    if (!hasAnyToken) {
      setMe(null);
      setKycStatus('NONE');
      setHasBankAccount(false);
      return null;
    }

    try {
      const meData = await authApi.getMe();
      setMe(meData);
      syncLocaleForUser(meData.id, meData.roles);

      const [kycRows, bankRows] = await Promise.all([
        apiRequest<Array<{ status: KycSummaryStatus }>>('/api/v1/me/kyc').catch(() => []),
        apiRequest<Array<{ id: string }>>('/api/v1/me/bank-accounts').catch(() => []),
      ]);
      const safeKycRows = Array.isArray(kycRows) ? kycRows : [];
      const approved = safeKycRows.find((r) => r.status === 'APPROVED');
      const latest = approved ?? safeKycRows[0];
      setKycStatus(latest?.status ?? 'NONE');
      setHasBankAccount(Array.isArray(bankRows) && bankRows.length > 0);
      return meData;
    } catch {
      sessionStore.clearAllTabs();
      setMe(null);
      setKycStatus('NONE');
      setHasBankAccount(false);
      return null;
    }
  }, []);

  useEffect(() => {
    void loadIdentity().finally(() => setInitialized(true));
    return sessionStore.subscribe(() => {
      if (!sessionStore.getAccessToken() && !sessionStore.getRefreshToken()) {
        setMe(null);
        setKycStatus('NONE');
        setHasBankAccount(false);
      } else if (!sessionStore.getAccessToken() && sessionStore.getRefreshToken()) {
        // Another tab switched activeRole -> reload identity transparently.
        void loadIdentity();
      }
    });
  }, [loadIdentity]);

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

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside <AuthProvider>');
  }
  return ctx;
}
