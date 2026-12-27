"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Check,
  ExternalLink,
  LoaderCircle,
  RefreshCw,
} from "lucide-react";
import { SettingsGroup } from "@/components/settings/collapsible-section";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { useBilling, useBillingInvoices } from "@/hooks/use-billing";
import type { AccountInfo } from "@/lib/account/rules";
import { ApiClientError, apiJson } from "@/lib/api-client";
import { PLAN_INFO } from "@/lib/billing/catalog";
import type {
  PlanOfferView,
  SubscriptionStatus,
  SubscriptionView,
} from "@/lib/billing/entitlements";

const STATUS_LABELS: Record<SubscriptionStatus, string> = {
  active: "Active",
  trialing: "Trial",
  past_due: "Payment failed",
  unpaid: "Unpaid",
  canceled: "Canceled",
  incomplete: "Not finished",
  incomplete_expired: "Expired",
  paused: "Paused",
};

function formatPrice(amount: number, currency: string): string {
  const whole = amount % 100 === 0;
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency: currency.toUpperCase(),
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(amount / 100);
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    date,
  );
}

function intervalLabel(interval: "month" | "year"): string {
  return interval === "year" ? "a year" : "a month";
}

function subscriptionLine(subscription: SubscriptionView): string {
  const end = subscription.currentPeriodEnd
    ? formatDate(subscription.currentPeriodEnd)
    : null;
  if (subscription.paymentIssue) {
    return "The last payment did not go through. Update your payment method to keep this plan.";
  }
  if (subscription.status === "trialing") {
    return end ? `Trial ends on ${end}.` : "Trial is active.";
  }
  if (subscription.cancelAtPeriodEnd) {
    return end ? `Ends on ${end}. You will not be charged again.` : "Ends at the end of this billing period.";
  }
  return end ? `Renews on ${end}.` : "Active.";
}

/**
 * Settings → Plan & billing. Shows the current plan, Stripe Customer Portal
 * button, available offers (only when a Stripe Price ID is configured), and
 * recent invoices. Checkout and the portal are Stripe-hosted pages.
 */
export function BillingSettings({
  account,
  readOnly = false,
}: {
  account: AccountInfo | null;
  readOnly?: boolean;
}) {
  const searchParams = useSearchParams();
  const billingReturn = searchParams.get("billing");
  const accountId = account?.id ?? null;
  const signedIn = Boolean(accountId) && !readOnly;

  const billingQuery = useBilling(signedIn ? accountId : null);
  const billing = billingQuery.data;
  const hasCustomer = Boolean(billing?.hasCustomer);
  const invoicesQuery = useBillingInvoices(
    signedIn ? accountId : null,
    signedIn && hasCustomer,
  );

  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pollCount, setPollCount] = useState(0);
  const { refetch } = billingQuery;

  const hasActivePlan = Boolean(
    billing?.subscriptions.some((subscription) => subscription.active),
  );

  // After Checkout returns, the webhook can take a few seconds. Look again
  // up to five times so the new plan shows without a manual reload.
  useEffect(() => {
    if (billingReturn !== "success" || hasActivePlan) return;
    if (pollCount >= 5) return;
    const timer = window.setTimeout(() => {
      setPollCount((count) => count + 1);
      void refetch();
    }, 3_000);
    return () => window.clearTimeout(timer);
  }, [billingReturn, hasActivePlan, pollCount, refetch]);

  async function startAction(key: string, path: string, body?: unknown) {
    if (busy) return;
    setBusy(key);
    setActionError(null);
    try {
      const response = await apiJson<{ ok: true; url: string }>(path, {
        method: "POST",
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      window.location.assign(response.url);
    } catch (error) {
      setActionError(
        error instanceof ApiClientError
          ? error.message
          : "Could not reach billing. Try again.",
      );
      setBusy(null);
    }
  }

  if (!signedIn) {
    return (
      <SettingsGroup
        title="Plan"
        headingId="billing-heading"
        description="Your zone2.fyi plan, invoices, and billing settings."
      >
        <p className="px-5 py-4 text-sm leading-relaxed text-muted sm:px-6">
          Demo mode is read-only. Create a zone2 account to see your plan and
          billing.
        </p>
      </SettingsGroup>
    );
  }

  if (billingQuery.isPending) {
    return (
      <SettingsGroup
        title="Plan"
        headingId="billing-heading"
        description="Your zone2.fyi plan, invoices, and billing settings."
      >
        <p
          role="status"
          className="inline-flex items-center gap-1.5 px-5 py-4 text-sm text-muted sm:px-6"
        >
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
          Loading your plan...
        </p>
      </SettingsGroup>
    );
  }

  if (billingQuery.isError || !billing) {
    return (
      <SettingsGroup
        title="Plan"
        headingId="billing-heading"
        description="Your zone2.fyi plan, invoices, and billing settings."
      >
        <div className="space-y-3 px-5 py-4 sm:px-6">
          <InlineAlert tone="error">
            {billingQuery.error instanceof ApiClientError
              ? billingQuery.error.message
              : "Could not load your plan. Try again."}
          </InlineAlert>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void billingQuery.refetch()}
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            Try again
          </Button>
        </div>
      </SettingsGroup>
    );
  }

  const activeSubscriptions = billing.subscriptions.filter(
    (subscription) => subscription.active,
  );
  const paymentIssue = activeSubscriptions.some(
    (subscription) => subscription.paymentIssue,
  );
  const plusOffers = billing.offers.filter((offer) => offer.plan === "plus");
  const showOffers = plusOffers.length > 0 && !billing.entitlements.plus;
  const invoices = invoicesQuery.data?.invoices ?? [];
  const monthlyPlus = plusOffers.find((offer) => offer.interval === "month");
  const yearlyPlus = plusOffers.find((offer) => offer.interval === "year");
  const yearlySavingsPercent =
    monthlyPlus && yearlyPlus && monthlyPlus.amount > 0
      ? Math.round((1 - yearlyPlus.amount / (monthlyPlus.amount * 12)) * 100)
      : 0;

  return (
    <>
      <SettingsGroup
        title="Plan"
        headingId="billing-heading"
        description="Your zone2.fyi plan, invoices, and billing settings. Payments are handled by Stripe."
      >
        <div className="space-y-4 px-5 py-4 sm:px-6">
          {billingReturn === "success" ? (
            <InlineAlert tone="success">
              {hasActivePlan
                ? "Your plan is active."
                : "Payment received. Your new plan can take a few seconds to show."}
            </InlineAlert>
          ) : null}
          {billingReturn === "cancel" ? (
            <InlineAlert tone="info">
              Checkout was canceled. You were not charged.
            </InlineAlert>
          ) : null}
          {paymentIssue ? (
            <InlineAlert tone="error">
              A payment did not go through. Update your payment method in
              Manage billing to keep your plan.
            </InlineAlert>
          ) : null}
          {actionError ? (
            <InlineAlert tone="error">{actionError}</InlineAlert>
          ) : null}

          {!billing.storeReady ? (
            <p className="text-sm leading-relaxed text-muted">
              Billing is not available right now. Try again later.
            </p>
          ) : activeSubscriptions.length > 0 ? (
            <ul className="divide-y divide-outline">
              {activeSubscriptions.map((subscription) => (
                <li
                  key={`${subscription.plan}-${subscription.status}`}
                  className="flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-on-surface">
                      {PLAN_INFO[subscription.plan].name}
                      <span className="inline-flex items-center rounded-full border border-outline bg-surface-muted px-2 py-0.5 text-[0.7rem] font-medium text-muted">
                        {STATUS_LABELS[subscription.status]}
                      </span>
                    </p>
                    <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
                      {subscriptionLine(subscription)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div>
              <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-on-surface">
                Free plan
                <span className="inline-flex items-center rounded-full border border-outline bg-surface-muted px-2 py-0.5 text-[0.7rem] font-medium text-muted">
                  Active
                </span>
              </p>
              <p className="mt-1 max-w-md text-sm leading-relaxed text-muted">
                The core training dashboard stays free.
              </p>
            </div>
          )}

          {billing.storeReady && billing.stripeReady && billing.hasCustomer ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void startAction("portal", "/api/billing/portal")}
              disabled={busy !== null}
            >
              {busy === "portal" ? (
                <LoaderCircle
                  aria-hidden="true"
                  className="size-3.5 animate-spin motion-reduce:animate-none"
                />
              ) : null}
              Manage billing
            </Button>
          ) : null}
        </div>
      </SettingsGroup>

      {showOffers ? (
        <SettingsGroup
          title="Upgrade to Plus"
          description={PLAN_INFO.plus.summary}
        >
          <div className="grid gap-3 px-5 py-4 sm:grid-cols-2 sm:gap-4 sm:px-6">
            {plusOffers.map((offer) => (
              <OfferCard
                key={offer.id}
                offer={offer}
                savingsPercent={
                  offer.interval === "year" ? yearlySavingsPercent : 0
                }
                busy={busy === `offer-${offer.id}`}
                disabled={busy !== null}
                onSelect={() =>
                  void startAction(`offer-${offer.id}`, "/api/billing/checkout", {
                    offer: offer.id,
                  })
                }
              />
            ))}
          </div>
          <p className="border-t border-outline px-5 py-3 text-xs leading-relaxed text-muted sm:px-6">
            Prices are in US dollars. Checkout and plan changes use Stripe.
            Cancel any time in Manage billing.
          </p>
        </SettingsGroup>
      ) : null}

      {hasCustomer && invoices.length > 0 ? (
        <SettingsGroup title="Invoices" description="Recent receipts from Stripe.">
          <ul className="divide-y divide-outline">
            {invoices.map((invoice) => (
              <li
                key={invoice.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3 sm:px-6"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium text-on-surface">
                    {invoice.number ? `Invoice ${invoice.number}` : "Invoice"}
                    <span className="ml-2 font-normal text-muted">
                      {STATUS_LABELS[invoice.status as SubscriptionStatus] ??
                        (invoice.status === "paid" ? "Paid" : invoice.status)}
                    </span>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {formatDate(invoice.createdAt)} ·{" "}
                    <span className="tnum">
                      {formatPrice(
                        invoice.paid ? invoice.amountPaid : invoice.total,
                        invoice.currency,
                      )}
                    </span>
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  {invoice.hostedUrl ? (
                    <a
                      href={invoice.hostedUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                    >
                      View
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  ) : null}
                  {invoice.pdfUrl ? (
                    <a
                      href={invoice.pdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary"
                    >
                      PDF
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </SettingsGroup>
      ) : null}

      {hasCustomer && invoicesQuery.isError ? (
        <p className="px-1 text-xs text-muted">
          Could not load invoices.{" "}
          <button
            type="button"
            onClick={() => void invoicesQuery.refetch()}
            className="font-medium text-on-surface underline decoration-outline-strong underline-offset-4 hover:decoration-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            Try again
          </button>
        </p>
      ) : null}
    </>
  );
}

function OfferCard({
  offer,
  savingsPercent,
  busy,
  disabled,
  onSelect,
}: {
  offer: PlanOfferView;
  savingsPercent: number;
  busy: boolean;
  disabled: boolean;
  onSelect: () => void;
}) {
  return (
    <div className="flex flex-col rounded-2xl border border-outline bg-surface-muted/40 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="flex items-baseline gap-1.5">
          <span className="tnum text-2xl font-semibold leading-none text-on-surface">
            {formatPrice(offer.amount, offer.currency)}
          </span>
          <span className="text-xs text-muted">
            {intervalLabel(offer.interval)}
          </span>
        </p>
        {savingsPercent > 0 ? (
          <span className="rounded-full border border-outline bg-surface px-2 py-0.5 text-[0.7rem] font-medium text-muted">
            Save {savingsPercent}%
          </span>
        ) : null}
      </div>
      <ul className="mt-3 space-y-1.5">
        {offer.features.map((feature) => (
          <li
            key={feature}
            className="flex items-start gap-2 text-sm leading-snug text-on-surface"
          >
            <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-surface-container text-on-surface">
              <Check aria-hidden="true" className="size-2.5" strokeWidth={2.4} />
            </span>
            {feature}
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        className="mt-4 w-full"
        onClick={onSelect}
        disabled={disabled}
      >
        {busy ? (
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 animate-spin motion-reduce:animate-none"
          />
        ) : null}
        Get {offer.name}
      </Button>
    </div>
  );
}
