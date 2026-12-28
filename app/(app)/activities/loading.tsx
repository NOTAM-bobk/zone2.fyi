import { ActivityLoadingSkeleton } from "@/components/app/app-loading-skeleton";

/**
 * Route loading UI for the activities section. The section layout keeps the
 * real tab bar visible; this skeleton fills only the content below it.
 */
export default function ActivitiesLoading() {
  return <ActivityLoadingSkeleton />;
}
