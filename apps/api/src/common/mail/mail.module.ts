import { Global, Module } from '@nestjs/common';

import { EMAIL_PROVIDER, SmtpEmailProvider } from './email-provider';
import { MailService } from './mail.service';
import { MailAdminController } from './mail-admin.controller';

@Global()
@Module({
  controllers: [MailAdminController],
  providers: [
    SmtpEmailProvider,
    { provide: EMAIL_PROVIDER, useExisting: SmtpEmailProvider },
    MailService,
  ],
  exports: [MailService, EMAIL_PROVIDER],
})
export class MailModule {}
