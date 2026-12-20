import nodemailer from "nodemailer";
import { env } from "../config/env";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface SendResult {
  provider: "brevo" | "smtp" | "console";
  messageId?: string;
  /** Ethereal only: a link to view the "sent" email in the browser. */
  preview?: string;
}

/**
 * Ported from RemindMe's mailer.js: same providers and the same choice order, now behind an
 * interface. The notifier depends on `Mailer`; which provider runs is decided once, in
 * createMailer(). Tests pass a fake. (The same pattern as Cache and PaymentGateway.)
 */
export interface Mailer {
  send(message: EmailMessage): Promise<SendResult>;
}

/** Brevo over HTTPS. Works on Render, whose free tier blocks outbound SMTP ports. */
export class BrevoMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: { email: string; name: string },
  ) {}

  async send({ to, subject, text }: EmailMessage): Promise<SendResult> {
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: {
        "api-key": this.apiKey,
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: this.from,
        to: [{ email: to }],
        subject,
        textContent: text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok)
      throw new Error(`Brevo responded ${res.status}: ${await res.text()}`);
    const body = (await res.json()) as { messageId?: string };
    return {
      provider: "brevo",
      ...(body.messageId && { messageId: body.messageId }),
    };
  }
}

/** SMTP via nodemailer: local development with Ethereal, or any SMTP server. */
export class SmtpMailer implements Mailer {
  // The type of whatever createTransport returns: avoids depending on how @types/nodemailer names it.
  private readonly transport: ReturnType<typeof nodemailer.createTransport>;

  constructor(
    config: { host: string; port: number; user: string; pass: string },
    private readonly from: { email: string; name: string },
  ) {
    this.transport = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.port === 465, // 465 = TLS from the start; 587 = upgrade with STARTTLS
      requireTLS: config.port !== 465,
      auth: { user: config.user, pass: config.pass },
      connectionTimeout: 10_000,
    });
  }

  async send({ to, subject, text }: EmailMessage): Promise<SendResult> {
    const info = await this.transport.sendMail({
      from: `"${this.from.name}" <${this.from.email}>`,
      to,
      subject,
      text,
    });
    const preview = nodemailer.getTestMessageUrl(info);
    return {
      provider: "smtp",
      messageId: info.messageId,
      ...(preview && { preview }),
    };
  }
}

/** No provider configured: print the email instead, so features are testable without setup. */
export class ConsoleMailer implements Mailer {
  async send({ to, subject, text }: EmailMessage): Promise<SendResult> {
    console.log(
      `\n--- email (not sent: no provider configured) ---\nTo: ${to}\nSubject: ${subject}\n\n${text}\n---\n`,
    );
    return { provider: "console" };
  }
}

/** Same order as RemindMe: Brevo if configured, else SMTP, else console. */
export function createMailer(): Mailer {
  const from = { email: env.MAIL_FROM_EMAIL, name: env.MAIL_FROM_NAME };
  if (env.BREVO_API_KEY) return new BrevoMailer(env.BREVO_API_KEY, from);
  if (env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS) {
    return new SmtpMailer(
      {
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
      from,
    );
  }
  return new ConsoleMailer();
}
