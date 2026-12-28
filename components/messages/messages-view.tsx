"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { IntervalsInbox } from "@/components/messages/intervals-inbox";
import { MyTempoInbox } from "@/components/messages/mytempo-inbox";
import type { MessageSource } from "@/lib/messages/types";

/**
 * Messaging entry. `/messages` opens Zone2 Group by default. `?source=` opens
 * a source directly: `?source=intervals` for intervals.icu, `?source=mytempo`
 * for Zone2 Group. intervals.icu appears only when that account is connected.
 * The source lives in the URL so refresh keeps the open inbox, and the tabs
 * in the top bar switch between Zone2 Group and intervals.icu.
 */
export function MessagesView({
  initialSource,
  initialContact = null,
  intervalsConnected,
}: {
  initialSource: MessageSource | null;
  /** Public ID of a coach or athlete to open in Zone2 Group. */
  initialContact?: string | null;
  intervalsConnected: boolean;
}) {
  const router = useRouter();
  // Zone2 Group is the default inbox. Without intervals.icu it is also the
  // only source, so there is nothing to switch.
  const effectiveInitial: MessageSource = intervalsConnected
    ? (initialSource ?? "mytempo")
    : "mytempo";
  const [previousInitial, setPreviousInitial] = useState(effectiveInitial);
  const [source, setSource] = useState<MessageSource>(effectiveInitial);
  // Remember the tab being left so the remounted inbox can slide its pill in.
  const [switchFrom, setSwitchFrom] = useState<MessageSource | null>(null);

  // Follow URL changes from back/forward navigation without an effect.
  if (effectiveInitial !== previousInitial) {
    setPreviousInitial(effectiveInitial);
    setSource(effectiveInitial);
    setSwitchFrom(null);
  }

  useEffect(() => {
    if (switchFrom === null) return;
    // Let the remounted inbox read the hint in its layout effect, then clear
    // it so later remounts do not replay the slide.
    const timer = window.setTimeout(() => setSwitchFrom(null), 0);
    return () => window.clearTimeout(timer);
  }, [switchFrom]);

  function goTo(next: MessageSource) {
    if (next === source || !intervalsConnected) return;
    setSwitchFrom(source);
    setSource(next);
    router.push(`/messages?source=${next}`, { scroll: false });
  }

  if (source === "intervals") {
    return <IntervalsInbox onSwitch={goTo} switchFrom={switchFrom} />;
  }

  return (
    <MyTempoInbox
      key={initialContact ?? "inbox"}
      initialContact={initialContact}
      onSwitch={goTo}
      intervalsConnected={intervalsConnected}
      switchFrom={switchFrom}
    />
  );
}
