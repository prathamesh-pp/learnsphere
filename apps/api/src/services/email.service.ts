import type { AppConfig } from "../config/env.js";

export interface EmailProvider {
  readonly isConfigured: boolean;
  sendPasswordResetEmail(input: { to: string; resetUrl: string; expiresInMinutes: number }): Promise<void>;
  sendInvitationEmail?(input: { to: string; inviteUrl: string; organizationName: string; roles: string[]; expiresInDays: number }): Promise<void>;
}

let warnedUnconfigured = false;
export function warnEmailProviderUnconfigured(): void {
  if (warnedUnconfigured) return;
  warnedUnconfigured = true;
  console.warn(JSON.stringify({ level: "warn", event: "email.provider_unconfigured", provider: "resend" }));
}

export class UnconfiguredEmailProvider implements EmailProvider {
  readonly isConfigured = false;
  async sendPasswordResetEmail(): Promise<void> {
    warnEmailProviderUnconfigured();
  }
}

export class ResendEmailProvider implements EmailProvider {
  readonly isConfigured = true;
  constructor(
    private readonly apiKey: string,
    private readonly fromEmail: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async sendPasswordResetEmail(input: { to: string; resetUrl: string; expiresInMinutes: number }): Promise<void> {
    const response = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.fromEmail,
        to: [input.to],
        subject: "Reset your LearnSphere password",
        text: [
          "We received a request to reset your LearnSphere password.",
          `Use this link within ${input.expiresInMinutes} minutes to set a new password:`,
          input.resetUrl,
          "",
          "If you did not request this, you can safely ignore this email.",
        ].join("\n"),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Resend delivery failed with status ${response.status}`);
    }
  }

  async sendInvitationEmail(input: { to: string; inviteUrl: string; organizationName: string; roles: string[]; expiresInDays: number }): Promise<void> {
    const response = await this.fetchImpl("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: this.fromEmail,
        to: [input.to],
        subject: `You're invited to join ${input.organizationName} on LearnSphere`,
        text: [
          `An administrator invited you to join ${input.organizationName} on LearnSphere.`,
          `Assigned role(s): ${input.roles.join(", ")}`,
          `Use this single-use link within ${input.expiresInDays} days to activate your account and set your password:`,
          input.inviteUrl,
          "",
          "If you did not expect this invitation, you can safely ignore this email.",
        ].join("\n"),
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      throw new Error(`Resend invitation delivery failed with status ${response.status}`);
    }
  }
}

export function createEmailProvider(config: Pick<AppConfig, "resendApiKey" | "resendFromEmail">): EmailProvider {
  if (!config.resendApiKey || !config.resendFromEmail) {
    return new UnconfiguredEmailProvider();
  }
  return new ResendEmailProvider(config.resendApiKey, config.resendFromEmail);
}
