import { Currency } from '@cvc/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
  Avatar,
  Badge,
  Breadcrumb,
  Button,
  Card,
  CardHeader,
  Chart,
  Checkbox,
  Combobox,
  ConfirmDialog,
  DatePicker,
  Drawer,
  EmptyState,
  FileUpload,
  FormField,
  IconButton,
  ImageGallery,
  Input,
  Metric,
  Modal,
  Notice,
  NumberInput,
  Progress,
  RadioGroup,
  Select,
  Skeleton,
  StatusBadge,
  Stepper,
  Switch,
  Table,
  Tabs,
  Textarea,
  Tooltip,
  useToast,
} from '@/components/ui';
import { NotFoundPage } from '@/features/errors/ErrorPages';
import { formatMoney } from '@/lib/format';

export function isProductionBuildOnly(): boolean {
  return import.meta.env.PROD && import.meta.env.VITE_ENABLE_STYLEGUIDE !== '1';
}

export default function StyleGuidePage() {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [vndAmount, setVndAmount] = useState('12500000');
  const [cnyAmount, setCnyAmount] = useState('3680.50');
  const [comboValue, setComboValue] = useState('vcb');
  const [radioValue, setRadioValue] = useState('PERSONAL');
  const [switchOn, setSwitchOn] = useState(true);
  const [checked, setChecked] = useState(true);
  const [tab, setTab] = useState('tokens');
  const [modalOpen, setModalOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  // F2 DoD: style guide is hidden in production.
  if (isProductionBuildOnly()) {
    return <NotFoundPage />;
  }

  const sampleRows = [
    { id: 'ORD-001', title: 'Inox 304', amount: 18500000, status: 'APPROVED' },
    { id: 'ORD-002', title: 'LED DOB', amount: 9200000, status: 'PENDING_SIGN' },
    { id: 'ORD-003', title: 'Cotton Set', amount: 34000000, status: 'REJECTED' },
  ];

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8">
      <Breadcrumb items={[{ label: t('nav.home'), to: '/' }, { label: t('styleguide.title') }]} />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">{t('styleguide.title')}</h1>
          <p className="mt-1 text-xs text-muted">{t('styleguide.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <Avatar name="Nguyen Van An" />
          <Badge tone="teal">WCAG AA</Badge>
          <StatusBadge status="APPROVED" />
        </div>
      </div>

      <Tabs
        value={tab}
        onChange={setTab}
        ariaLabel={t('styleguide.title')}
        items={[
          { key: 'tokens', label: t('styleguide.colorsHeading') },
          { key: 'forms', label: t('styleguide.formsHeading') },
          { key: 'overlays', label: t('styleguide.overlaysHeading') },
        ]}
      />

      <Card>
        <CardHeader title={t('styleguide.colorsHeading')} />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {[
            ['Navy', 'bg-navy text-white'],
            ['Teal', 'bg-teal text-white'],
            ['Mint', 'bg-mint text-teal'],
            ['Surface', 'bg-surface text-ink border border-line'],
            ['Warning', 'bg-warning-bg text-warning border border-warning-border'],
            ['Danger', 'bg-danger-bg text-danger border border-danger-border'],
          ].map(([name, cls]) => (
            <div key={name} className={`rounded-md p-3 text-xs font-bold ${cls}`}>
              {name}
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader title={t('styleguide.buttonsHeading')} />
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="primary" icon="check" onClick={() => pushToast(t('common.copied'))}>
            Primary
          </Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="navy">Navy</Button>
          <Button variant="soft">Soft</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger" icon="trash">
            Danger
          </Button>
          <Button variant="primary" loading>
            Loading
          </Button>
          <Tooltip content={t('common.copy')}>
            <IconButton icon="copy" aria-label={t('common.copy')} />
          </Tooltip>
        </div>
      </Card>

      <Card>
        <CardHeader title={t('styleguide.formsHeading')} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <FormField label={t('auth.emailLabel')} required>
            {(props) => (
              <Input {...props} icon="message" placeholder={t('auth.emailPlaceholder')} />
            )}
          </FormField>
          <FormField label={t('auth.passwordLabel')} required>
            {(props) => (
              <Input {...props} type="password" passwordToggle defaultValue="Secret1234" />
            )}
          </FormField>
          <FormField label="VND">
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.VND}
                value={vndAmount}
                onChange={setVndAmount}
              />
            )}
          </FormField>
          <FormField label="CNY">
            {(props) => (
              <NumberInput
                {...props}
                currency={Currency.CNY}
                value={cnyAmount}
                onChange={setCnyAmount}
              />
            )}
          </FormField>
          <FormField label={t('account.bankNameLabel')}>
            {(props) => (
              <Combobox
                id={props.id}
                value={comboValue}
                onChange={setComboValue}
                options={[
                  { value: 'vcb', label: 'Vietcombank (VCB)' },
                  { value: 'tcb', label: 'Techcombank (TCB)' },
                  { value: 'acb', label: 'ACB' },
                ]}
              />
            )}
          </FormField>
          <FormField label="Date">
            {(props) => <DatePicker {...props} defaultValue="2026-12-04" />}
          </FormField>
          <FormField label={t('common.status')}>
            {(props) => (
              <Select
                {...props}
                options={[
                  { value: 'ACTIVE', label: 'ACTIVE' },
                  { value: 'PENDING', label: 'PENDING' },
                ]}
              />
            )}
          </FormField>
          <FormField label={t('pos.noteLabel')} fullWidth>
            {(props) => <Textarea {...props} rows={2} />}
          </FormField>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-6">
          <RadioGroup
            name="sg-org"
            legend={t('account.orgTypeLabel')}
            value={radioValue}
            onChange={setRadioValue}
            options={[
              { value: 'PERSONAL', label: t('account.orgPersonal') },
              { value: 'COMPANY', label: t('account.orgCompany') },
            ]}
          />
          <Switch checked={switchOn} onChange={setSwitchOn} label="2FA" />
          <Checkbox
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            label={t('account.defaultBankLabel')}
          />
        </div>
        <div className="mt-4 max-w-md">
          <FileUpload label={t('kyc.docFront')} progress={65} onSelectFile={() => undefined} />
        </div>
      </Card>

      <Card>
        <CardHeader title={t('styleguide.feedbackHeading')} />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <Metric
            label="VND"
            value={formatMoney('125000000', Currency.VND, i18n.language)}
            icon="wallet"
          />
          <Metric
            label="CNY"
            value={formatMoney('45200.75', Currency.CNY, i18n.language)}
            icon="globe"
          />
          <Metric label="SLA" value="24h" icon="clock" />
        </div>
        <div className="mt-4 space-y-3">
          <Notice variant="info">{t('brand.riskDisclaimer')}</Notice>
          <Notice variant="warning">{t('home.riskBannerBody')}</Notice>
          <Progress value={72} label="Lot progress" />
          <Stepper
            ariaLabel="Order stages"
            steps={[
              { key: 's1', label: '1. RFQ', state: 'done' },
              { key: 's2', label: '2. Contract', state: 'current' },
              { key: 's3', label: '3. Shipping', state: 'pending' },
            ]}
          />
          <Table
            rowKey={(r) => r.id}
            rows={sampleRows}
            columns={[
              { key: 'id', header: 'ID', render: (r) => <b>{r.id}</b>, sortValue: (r) => r.id },
              { key: 'title', header: 'Item', render: (r) => r.title },
              {
                key: 'amount',
                header: 'Amount',
                align: 'right',
                sortValue: (r) => r.amount,
                render: (r) => formatMoney(r.amount, Currency.VND, i18n.language),
              },
              {
                key: 'status',
                header: t('common.status'),
                render: (r) => <StatusBadge status={r.status} />,
              },
            ]}
          />
          <Skeleton className="h-4 w-48" />
          <EmptyState title={t('common.noResults')} />
        </div>
      </Card>

      <Card>
        <CardHeader title={t('styleguide.overlaysHeading')} />
        <div className="flex flex-wrap gap-2.5">
          <Button variant="secondary" onClick={() => setModalOpen(true)}>
            Modal
          </Button>
          <Button variant="secondary" onClick={() => setDrawerOpen(true)}>
            Drawer
          </Button>
          <Button variant="danger" onClick={() => setConfirmOpen(true)}>
            ConfirmDialog
          </Button>
        </div>
        <div className="mt-5 grid grid-cols-1 gap-6 md:grid-cols-2">
          <ImageGallery
            images={[
              { src: '/assets/banners/service-1.webp', alt: t('home.banner1Alt') },
              { src: '/assets/banners/service-2.webp', alt: t('home.banner2Alt') },
              { src: '/assets/banners/service-3.webp', alt: t('home.banner3Alt') },
            ]}
          />
          <Chart
            title="Sell-out"
            data={[
              { label: 'W1', value: 24 },
              { label: 'W2', value: 42 },
              { label: 'W3', value: 38 },
              { label: 'W4', value: 61 },
            ]}
          />
        </div>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="Modal">
        <p className="text-xs text-muted">{t('brand.riskDisclaimer')}</p>
      </Modal>
      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} title="Drawer">
        <p className="text-xs text-muted">{t('brand.riskDisclaimer')}</p>
      </Drawer>
      <ConfirmDialog
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={() => setConfirmOpen(false)}
        title={t('common.confirm')}
        description={t('brand.riskDisclaimer')}
        danger
      />
    </div>
  );
}
