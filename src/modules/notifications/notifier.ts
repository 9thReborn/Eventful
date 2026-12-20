import type { Mailer } from "../../lib/mailer";
import type { Realtime } from "../../lib/realtime";
import {
  NotificationModel,
  toNotificationDto,
  type NotificationType,
} from "./notification.model";

export interface NotifyInput {
  user: { id: string; email: string };
  type: NotificationType;
  title: string;
  body: string;
  eventId?: string;
}

/**
 * Sends one notification on all three channels, cheapest and most reliable first:
 *  1. Store it in the inbox (the source of truth: survives being offline).
 *  2. Push it over WebSocket (instant, if the user is online; otherwise silently dropped).
 *  3. Email it.
 *
 * An email failure is logged but NOT thrown. Throwing would make the reminder worker retry
 * the whole notification, duplicating the inbox entry and the push the user already got.
 * Trade-off: if the email provider is down, that one email is lost, but the user is still
 * notified in-app.
 */
export class Notifier {
  constructor(
    private readonly mailer: Mailer,
    private readonly realtime: Realtime,
  ) {}

  async notify(input: NotifyInput): Promise<void> {
    const notification = await NotificationModel.create({
      user: input.user.id,
      type: input.type,
      title: input.title,
      body: input.body,
      eventId: input.eventId ?? null,
    });
    this.realtime.emitToUser(
      input.user.id,
      "notification",
      toNotificationDto(notification),
    );

    try {
      const result = await this.mailer.send({
        to: input.user.email,
        subject: input.title,
        text: input.body,
      });
      if (result.preview) console.log(`Email preview: ${result.preview}`);
    } catch (err) {
      console.error(
        `Email to ${input.user.email} failed:`,
        (err as Error).message,
      );
    }
  }
}
