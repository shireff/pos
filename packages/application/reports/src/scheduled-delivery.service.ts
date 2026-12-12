export interface ReportSubscription {
  id: string;
  userId: string;
  companyId: string;
  reportType: string;
  frequency: 'daily' | 'weekly';
  channel: 'email' | 'in-app';
  lastSentAt: string | null;
  createdAt: string;
  /** Address the report goes to. Resolved by `resolveRecipientEmail` when absent. */
  recipientEmail?: string;
}

export interface ReportDeliveryEmail {
  to: string;
  subject: string;
  body: string;
  unsubscribeUrl?: string;
}

/**
 * Port for whatever actually sends mail. The free implementation is an SMTP
 * server the operator runs (see SmtpEmailProvider in
 * @packages/infrastructure-notifications); a hosted vendor would sit behind the
 * same port as optional configuration, never as a requirement.
 */
export interface ReportEmailTransport {
  send(message: ReportDeliveryEmail): Promise<void>;
}

export interface ReportInAppDelivery {
  subscriptionId: string;
  userId: string;
  companyId: string;
  reportType: string;
  deliveredAt: string;
}

/** Port for the in-app notification store. */
export interface ReportInAppSink {
  save(delivery: ReportInAppDelivery): Promise<void>;
}

export type ScheduledDeliveryErrorCode =
  | 'EMAIL_TRANSPORT_NOT_CONFIGURED'
  | 'EMAIL_RECIPIENT_UNKNOWN'
  | 'IN_APP_SINK_NOT_CONFIGURED'
  | 'DELIVERY_FAILED';

export interface ScheduledDeliveryInput {
  subscription: ReportSubscription;
}

export interface ScheduledDeliveryResult {
  success: boolean;
  deliveredAt: string;
  channel: string;
  error?: string;
  errorCode?: ScheduledDeliveryErrorCode;
}

export interface ScheduledDeliveryDeps {
  emailTransport?: ReportEmailTransport;
  inAppSink?: ReportInAppSink;
  resolveRecipientEmail?: (subscription: ReportSubscription) => Promise<string | null> | string | null;
  unsubscribeBaseUrl?: string;
  now?: () => Date;
}

class DeliveryUnavailableError extends Error {
  public readonly errorCode: ScheduledDeliveryErrorCode;

  public constructor(errorCode: ScheduledDeliveryErrorCode, message: string) {
    super(message);
    this.name = 'DeliveryUnavailableError';
    this.errorCode = errorCode;
  }
}

/**
 * ScheduledDeliveryService — sends a due report through the configured channel.
 *
 * Delivery never reports success it did not achieve. If no email transport is
 * configured, or no recipient address is known, the result is a failure with a
 * code the caller can act on, because a report silently marked "delivered" is
 * worse than one that says why it did not go out.
 */
export class ScheduledDeliveryService {
  public constructor(private readonly deps: ScheduledDeliveryDeps = {}) {}

  async execute(input: ScheduledDeliveryInput): Promise<ScheduledDeliveryResult> {
    const { subscription } = input;
    const now = this.deps.now ? this.deps.now() : new Date();
    const deliveredAt = now.toISOString();

    if (!this.isDue(subscription, now)) {
      return { success: false, deliveredAt, channel: subscription.channel };
    }

    try {
      await this.deliver(subscription, deliveredAt);
      return { success: true, deliveredAt, channel: subscription.channel };
    } catch (error) {
      return {
        success: false,
        deliveredAt,
        channel: subscription.channel,
        error: error instanceof Error ? error.message : 'Delivery failed',
        errorCode: error instanceof DeliveryUnavailableError ? error.errorCode : 'DELIVERY_FAILED',
      };
    }
  }

  private async deliver(subscription: ReportSubscription, deliveredAt: string): Promise<void> {
    switch (subscription.channel) {
      case 'email':
        await this.sendEmail(subscription, deliveredAt);
        break;
      case 'in-app':
        await this.sendInAppNotification(subscription, deliveredAt);
        break;
    }
  }

  private async sendEmail(subscription: ReportSubscription, deliveredAt: string): Promise<void> {
    if (!this.deps.emailTransport) {
      throw new DeliveryUnavailableError(
        'EMAIL_TRANSPORT_NOT_CONFIGURED',
        'Email delivery is not configured, so this report was not sent. Set SMTP_HOST and SMTP_FROM to a mail ' +
          'server you run, or supply another ReportEmailTransport.',
      );
    }

    const to = await this.resolveRecipient(subscription);
    if (!to) {
      throw new DeliveryUnavailableError(
        'EMAIL_RECIPIENT_UNKNOWN',
        `No email address is known for subscription ${subscription.id}, so this report was not sent.`,
      );
    }

    await this.deps.emailTransport.send({
      to,
      subject: `Scheduled ${subscription.frequency} report: ${subscription.reportType}`,
      body: this.renderBody(subscription, deliveredAt),
      ...(this.deps.unsubscribeBaseUrl
        ? { unsubscribeUrl: `${this.deps.unsubscribeBaseUrl}?userId=${encodeURIComponent(subscription.userId)}` }
        : {}),
    });
  }

  private async sendInAppNotification(subscription: ReportSubscription, deliveredAt: string): Promise<void> {
    if (!this.deps.inAppSink) {
      throw new DeliveryUnavailableError(
        'IN_APP_SINK_NOT_CONFIGURED',
        'No in-app notification store is configured, so this report was not delivered in-app.',
      );
    }

    await this.deps.inAppSink.save({
      subscriptionId: subscription.id,
      userId: subscription.userId,
      companyId: subscription.companyId,
      reportType: subscription.reportType,
      deliveredAt,
    });
  }

  private async resolveRecipient(subscription: ReportSubscription): Promise<string | null> {
    if (this.deps.resolveRecipientEmail) {
      return this.deps.resolveRecipientEmail(subscription);
    }
    return subscription.recipientEmail ?? null;
  }

  private renderBody(subscription: ReportSubscription, deliveredAt: string): string {
    const lines = [
      `Scheduled ${subscription.frequency} report: ${subscription.reportType}`,
      '',
      `Company: ${subscription.companyId}`,
      `Subscription: ${subscription.id}`,
      `Generated: ${deliveredAt}`,
      '',
      'Generated from data on your own installation.',
    ];

    if (this.deps.unsubscribeBaseUrl) {
      lines.push(
        '',
        `Unsubscribe: ${this.deps.unsubscribeBaseUrl}?userId=${encodeURIComponent(subscription.userId)}`,
      );
    }

    return lines.join('\n');
  }

  private isDue(subscription: ReportSubscription, now: Date): boolean {
    if (!subscription.lastSentAt) return true;
    const lastSent = new Date(subscription.lastSentAt);
    const diffMs = now.getTime() - lastSent.getTime();
    const diffHours = diffMs / (1000 * 60 * 60);

    if (subscription.frequency === 'daily') return diffHours >= 24;
    if (subscription.frequency === 'weekly') return diffHours >= 168;
    return false;
  }
}
