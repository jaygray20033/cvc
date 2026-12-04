import { Currency } from '@cvc/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';

import {
  AsyncStateView,
  Badge,
  Button,
  Card,
  CardHeader,
  FormField,
  Input,
  Metric,
  Notice,
  NumberInput,
  Select,
  StatusBadge,
  useToast,
} from '@/components/ui';
import { useAuth } from '@/features/auth/AuthContext';
import { ApiClientError } from '@/lib/api-client';
import { formatDateTime, formatMoney } from '@/lib/format';
import { useRealtimeSubscription } from '@/lib/realtime';

import { participantApi, type UserBankAccountItem } from '../api';

export default function ParticipantWalletPage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const { kycStatus, meetsKycLevel } = useAuth();

  const [selectedBankId, setSelectedBankId] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawNote, setWithdrawNote] = useState('');
  const [actionError, setActionError] = useState<ApiClientError | null>(null);

  const walletQuery = useQuery({
    queryKey: ['participant', 'wallet'],
    queryFn: ({ signal }) => participantApi.getWallet(signal),
  });

  const txQuery = useQuery({
    queryKey: ['participant', 'wallet-tx'],
    queryFn: ({ signal }) => participantApi.listWalletTransactions({ page: 1, limit: 20 }, signal),
  });

  const banksQuery = useQuery({
    queryKey: ['participant', 'bank-accounts'],
    queryFn: ({ signal }) => participantApi.listMyBankAccounts(signal),
  });

  const withdrawalsQuery = useQuery({
    queryKey: ['participant', 'withdrawals'],
    queryFn: ({ signal }) => participantApi.listWithdrawals({ page: 1, limit: 20 }, signal),
  });

  const bankAccounts: UserBankAccountItem[] = Array.isArray(banksQuery.data)
    ? banksQuery.data
    : (banksQuery.data?.items ?? []);

  useEffect(() => {
    if (!selectedBankId && bankAccounts.length > 0 && bankAccounts[0]) {
      setSelectedBankId(bankAccounts[0].id);
    }
  }, [bankAccounts, selectedBankId]);

  useRealtimeSubscription({
    onEvent: (event) => {
      if (event === 'notification.new' || event === 'payment.status') {
        void walletQuery.refetch();
        void txQuery.refetch();
        void withdrawalsQuery.refetch();
      }
    },
  });

  const canWithdrawKyc = meetsKycLevel('FULL') && bankAccounts.length > 0;

  const createWithdrawMutation = useMutation({
    mutationFn: () =>
      participantApi.createWithdrawal({
        amount: Number(withdrawAmount),
        bankAccountId: selectedBankId,
        note: withdrawNote.trim() || undefined,
      }),
    onSuccess: () => {
      setActionError(null);
      setWithdrawAmount('');
      setWithdrawNote('');
      pushToast(t('participant.wallet.withdrawCreatedToast'));
      void walletQuery.refetch();
      void withdrawalsQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const confirmReceivedMutation = useMutation({
    mutationFn: (withdrawalId: string) => participantApi.confirmWithdrawalReceived(withdrawalId),
    onSuccess: () => {
      void withdrawalsQuery.refetch();
      void walletQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (withdrawalId: string) => participantApi.cancelWithdrawal(withdrawalId),
    onSuccess: () => {
      void withdrawalsQuery.refetch();
      void walletQuery.refetch();
    },
    onError: (err) => {
      if (err instanceof ApiClientError) setActionError(err);
    },
  });

  const handleDownloadStatement = async (format: 'csv' | 'pdf') => {
    setActionError(null);
    try {
      const { blob, filename } = await participantApi.downloadWalletStatement({ format });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const handleOpenProof = async (withdrawalId: string) => {
    setActionError(null);
    try {
      const res = await participantApi.getWithdrawalProofUrl(withdrawalId);
      window.open(res.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      if (err instanceof ApiClientError) setActionError(err);
    }
  };

  const wallet = walletQuery.data;
  const limits = withdrawalsQuery.data?.limits;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-ink">{t('participant.wallet.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('participant.wallet.subtitle')}</p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            onClick={() => void handleDownloadStatement('csv')}
          >
            {t('participant.wallet.statementDownloadCsv')}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            icon="download"
            onClick={() => void handleDownloadStatement('pdf')}
          >
            {t('participant.wallet.statementDownloadPdf')}
          </Button>
        </div>
      </div>

      {actionError ? <Notice variant="danger">{actionError.message}</Notice> : null}

      <AsyncStateView
        isLoading={walletQuery.isLoading}
        error={walletQuery.error}
        onRetry={() => void walletQuery.refetch()}
      >
        {wallet ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <Metric
                label={t('participant.wallet.availableBalanceLabel')}
                value={formatMoney(wallet.available, Currency.VND, i18n.language)}
              />
              <Metric
                label={t('participant.wallet.heldBalanceLabel')}
                value={formatMoney(wallet.held, Currency.VND, i18n.language)}
              />
              <Metric
                label={t('participant.wallet.totalBalanceLabel')}
                value={formatMoney(wallet.balance, Currency.VND, i18n.language)}
              />
            </div>

            {/* F35 DoD: Explicit explanation of Held Balance */}
            <Notice variant="info" title={t('participant.wallet.heldExplanationTitle')}>
              <p className="text-xs leading-relaxed">
                {t('participant.wallet.heldExplanationBody')}
              </p>
            </Notice>

            {/* Withdrawal Request Form (F35 DoD: Strictly locked when KYC FULL is not satisfied) */}
            <Card className="space-y-4">
              <CardHeader title={t('participant.wallet.withdrawFormHeading')} />

              {limits ? (
                <div className="rounded-md border border-line bg-surface-alt/50 p-3 text-xs text-ink">
                  {t('participant.wallet.dailyLimitInfo', {
                    dailyLimit: formatMoney(limits.dailyLimit, Currency.VND, i18n.language),
                    usedToday: formatMoney(limits.usedToday, Currency.VND, i18n.language),
                    remainingToday: formatMoney(limits.remainingToday, Currency.VND, i18n.language),
                    minAmount: formatMoney(limits.minAmount, Currency.VND, i18n.language),
                  })}
                </div>
              ) : null}

              {!canWithdrawKyc ? (
                <Notice variant="warning" title={t('participant.wallet.kycBlockedTitle')}>
                  <div className="space-y-2.5 text-xs">
                    <p>{t('participant.wallet.kycBlockedBody')}</p>
                    <div className="flex flex-wrap gap-3">
                      {kycStatus !== 'APPROVED' ? (
                        <Link to="/app/account/kyc" className="font-bold text-teal hover:underline">
                          {t('participant.wallet.completeKycCta')} →
                        </Link>
                      ) : null}
                      {bankAccounts.length === 0 ? (
                        <Link
                          to="/app/account/profile"
                          className="font-bold text-teal hover:underline"
                        >
                          {t('participant.wallet.addBankCta')} →
                        </Link>
                      ) : null}
                    </div>
                  </div>
                </Notice>
              ) : null}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FormField label={t('participant.wallet.bankSelectLabel')} required>
                  {(props) => (
                    <Select
                      {...props}
                      disabled={!canWithdrawKyc}
                      value={selectedBankId}
                      onChange={(e) => setSelectedBankId(e.target.value)}
                      options={bankAccounts.map((b) => ({
                        value: b.id,
                        label: `${b.bankName} — ${b.accountNoMasked ?? `****${b.accountNoLast4 ?? ''}`} (${b.holderName})`,
                      }))}
                    />
                  )}
                </FormField>

                <FormField label={t('participant.wallet.withdrawAmountLabel')} required>
                  {(props) => (
                    <NumberInput
                      {...props}
                      disabled={!canWithdrawKyc}
                      currency={Currency.VND}
                      value={withdrawAmount}
                      onChange={setWithdrawAmount}
                    />
                  )}
                </FormField>

                <FormField label={t('participant.wallet.withdrawNoteLabel')}>
                  {(props) => (
                    <Input
                      {...props}
                      disabled={!canWithdrawKyc}
                      value={withdrawNote}
                      onChange={(e) => setWithdrawNote(e.target.value)}
                    />
                  )}
                </FormField>
              </div>

              <div>
                <Button
                  loading={createWithdrawMutation.isPending}
                  disabled={
                    !canWithdrawKyc ||
                    !withdrawAmount ||
                    Number(withdrawAmount) <= 0 ||
                    !selectedBankId ||
                    createWithdrawMutation.isPending
                  }
                  onClick={() => createWithdrawMutation.mutate()}
                >
                  {t('participant.wallet.submitWithdrawAction')}
                </Button>
              </div>
            </Card>

            {/* Withdrawal Requests Status & Disbursement Proof */}
            <Card className="space-y-4">
              <CardHeader title={t('participant.wallet.withdrawalsHeading')} />
              {(withdrawalsQuery.data?.items ?? []).length === 0 ? (
                <p className="text-xs text-muted">{t('participant.wallet.withdrawalsEmpty')}</p>
              ) : (
                <div className="space-y-3 text-xs">
                  {(withdrawalsQuery.data?.items ?? []).map((wd) => (
                    <div
                      key={wd.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-3.5"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-bold text-ink">{wd.withdrawalNo}</span>
                          <StatusBadge status={wd.status} />
                          <span className="font-mono font-extrabold text-teal">
                            {formatMoney(String(wd.amount), Currency.VND, i18n.language)}
                          </span>
                        </div>
                        {wd.bankAccount ? (
                          <div className="text-[11px] text-muted">
                            {wd.bankAccount.bankName} · {wd.bankAccount.accountNoMasked} ·{' '}
                            {wd.bankAccount.holderName}
                          </div>
                        ) : null}
                        {wd.rejectionReason ? (
                          <div className="text-[11px] font-medium text-danger">
                            {wd.rejectionReason}
                          </div>
                        ) : null}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {wd.proof?.available ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleOpenProof(wd.id)}
                          >
                            {t('participant.wallet.viewPayoutProof')}
                          </Button>
                        ) : null}

                        {wd.status === 'COMPLETED' && !wd.confirmedAt ? (
                          <Button
                            size="sm"
                            loading={confirmReceivedMutation.isPending}
                            onClick={() => confirmReceivedMutation.mutate(wd.id)}
                          >
                            {t('participant.wallet.confirmReceivedAction')}
                          </Button>
                        ) : null}

                        {(wd.status === 'PENDING' || wd.status === 'APPROVED') && (
                          <Button
                            size="sm"
                            variant="ghost"
                            loading={cancelMutation.isPending}
                            onClick={() => cancelMutation.mutate(wd.id)}
                          >
                            {t('participant.wallet.cancelWithdrawAction')}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {/* Wallet Ledger Transactions */}
            <Card className="space-y-4">
              <CardHeader title={t('participant.wallet.txHistoryHeading')} />
              {(txQuery.data?.items ?? []).length === 0 ? (
                <p className="text-xs text-muted">{t('participant.wallet.txHistoryEmpty')}</p>
              ) : (
                <div className="space-y-2 text-xs">
                  {(txQuery.data?.items ?? []).map((tx) => (
                    <div
                      key={tx.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line/80 bg-surface-alt/30 p-3"
                    >
                      <div>
                        <div className="font-semibold text-ink">
                          {tx.note ?? tx.transaction.note ?? tx.transaction.type}
                        </div>
                        <div className="text-[11px] text-muted">
                          {formatDateTime(tx.createdAt, i18n.language)}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={tx.direction === 'IN' ? 'teal' : 'orange'}>
                          {tx.direction}
                        </Badge>
                        <span className="font-mono font-bold text-ink">
                          {formatMoney(tx.amount, Currency.VND, i18n.language)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        ) : null}
      </AsyncStateView>
    </div>
  );
}
