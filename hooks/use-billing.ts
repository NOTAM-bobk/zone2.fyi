"use client";

import { useQuery } from "@tanstack/react-query";
import { apiJson } from "@/lib/api-client";
import type { BillingInvoiceView, BillingView } from "@/lib/billing/entitlements";
import { apiRetryDelay, shouldRetryApiQuery } from "@/lib/query-retry";

/** Plan, subscriptions, and available offers for the signed-in account. */
export function useBilling(accountId: string | null) {
  return useQuery({
    queryKey: ["billing", accountId],
    enabled: Boolean(accountId),
    queryFn: async () =>
      (await apiJson<{ ok: true; billing: BillingView }>("/api/billing"))
        .billing,
    staleTime: 30_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}

export type BillingInvoicesResponse = {
  ok: true;
  available: boolean;
  invoices: BillingInvoiceView[];
};

/** Recent Stripe invoices, loaded only when the account has a customer. */
export function useBillingInvoices(
  accountId: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ["billing-invoices", accountId],
    enabled: Boolean(accountId) && enabled,
    queryFn: () =>
      apiJson<BillingInvoicesResponse>("/api/billing/invoices"),
    staleTime: 60_000,
    retry: shouldRetryApiQuery,
    retryDelay: apiRetryDelay,
  });
}
