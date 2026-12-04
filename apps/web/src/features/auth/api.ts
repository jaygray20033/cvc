import type { Role } from '@cvc/shared';

import { apiRequest } from '@/lib/api-client';

export interface PublicUserSummary {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: string | null;
}

export type LoginApiResponse =
  | {
      twoFactorRequired: true;
      pendingToken: string;
    }
  | {
      twoFactorRequired?: false;
      accessToken: string;
      refreshToken: string;
      user: PublicUserSummary;
    };

export interface MeSummary {
  id: string;
  email: string;
  status: string;
  emailVerifiedAt: string | null;
  termsVersion?: string | null;
  termsAcceptedAt?: string | null;
  roles: string[];
  activeRole: Role | string;
}

export interface SessionInfo {
  id: string;
  ip: string | null;
  userAgent: string | null;
  lastUsedAt: string;
  createdAt: string;
  isCurrent: boolean;
}

export const authApi = {
  register(input: {
    email: string;
    password: string;
    phone?: string;
    acceptTerms?: boolean;
    termsVersion?: string;
  }) {
    return apiRequest<{ message: string; termsVersion?: string; termsAcceptedAt?: string }>(
      '/api/v1/auth/register',
      {
        method: 'POST',
        skipAuth: true,
        body: input,
      },
    );
  },

  acceptTerms(input: { termsVersion: string; documentScope?: string }) {
    return apiRequest<{ termsVersion: string; documentScope: string; acceptedAt: string }>(
      '/api/v1/me/terms-consent',
      {
        method: 'POST',
        body: input,
      },
    );
  },

  verifyEmail(token: string) {
    return apiRequest<{ message: string }>('/api/v1/auth/verify-email', {
      method: 'POST',
      skipAuth: true,
      body: { token },
    });
  },

  login(input: { email: string; password: string }) {
    return apiRequest<LoginApiResponse>('/api/v1/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  requestOtp(email: string) {
    return apiRequest<{ message: string }>('/api/v1/auth/otp/request', {
      method: 'POST',
      skipAuth: true,
      body: { email },
    });
  },

  verifyOtp(input: { email: string; code: string }) {
    return apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: PublicUserSummary;
    }>('/api/v1/auth/otp/verify', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  verify2fa(input: { pendingToken: string; code: string }) {
    return apiRequest<{
      accessToken: string;
      refreshToken: string;
      user: PublicUserSummary;
    }>('/api/v1/auth/2fa/verify', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  forgotPassword(email: string) {
    return apiRequest<{ message: string }>('/api/v1/auth/forgot-password', {
      method: 'POST',
      skipAuth: true,
      body: { email },
    });
  },

  resetPassword(input: { token: string; newPassword: string }) {
    return apiRequest<{ message: string }>('/api/v1/auth/reset-password', {
      method: 'POST',
      skipAuth: true,
      body: input,
    });
  },

  changePassword(input: { currentPassword: string; newPassword: string }) {
    return apiRequest<{ message: string }>('/api/v1/auth/change-password', {
      method: 'POST',
      body: input,
    });
  },

  setup2fa() {
    return apiRequest<{ secret: string; otpauthUri: string }>('/api/v1/auth/2fa/setup', {
      method: 'POST',
    });
  },

  enable2fa(code: string) {
    return apiRequest<{ message: string; recoveryCodes: string[] }>('/api/v1/auth/2fa/enable', {
      method: 'POST',
      body: { code },
    });
  },

  disable2fa(password: string) {
    return apiRequest<{ message: string }>('/api/v1/auth/2fa/disable', {
      method: 'POST',
      body: { password },
    });
  },

  logout(refreshToken?: string | null) {
    return apiRequest<{ message?: string }>('/api/v1/auth/logout', {
      method: 'POST',
      body: refreshToken ? { refreshToken } : {},
    });
  },

  listSessions(signal?: AbortSignal) {
    return apiRequest<SessionInfo[]>('/api/v1/auth/sessions', {
      method: 'GET',
      signal,
    });
  },

  revokeSession(id: string) {
    return apiRequest<{ message: string }>(`/api/v1/auth/sessions/${id}`, {
      method: 'DELETE',
    });
  },

  getMe(signal?: AbortSignal) {
    return apiRequest<MeSummary>('/api/v1/me', {
      method: 'GET',
      signal,
    });
  },

  switchActiveRole(role: Role | string) {
    return apiRequest<{ accessToken: string; activeRole: string }>('/api/v1/me/active-role', {
      method: 'POST',
      body: { role },
    });
  },
};
