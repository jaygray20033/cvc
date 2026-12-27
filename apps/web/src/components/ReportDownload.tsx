import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { Button } from '@/components/ui';
import { apiDownloadBlob } from '@/lib/api-client';

export function ReportDownload({ id }: { id: string }) {
  const { t } = useTranslation();
  const download = useMutation({
    mutationFn: () =>
      apiDownloadBlob('/api/v1/reports/exports/' + encodeURIComponent(id) + '/download'),
    onSuccess: ({ blob, filename }) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    },
  });
  return (
    <Button
      size="sm"
      variant="secondary"
      icon="download"
      loading={download.isPending}
      onClick={() => download.mutate()}
    >
      {download.isError ? t('common.retry') : t('common.download')}
    </Button>
  );
}
