import { useSyncExternalStore } from 'react';
import type { IssueFilters } from './feedbackApi';
export type FeedbackPage = 'dashboard' | 'issues';
let navigate: ((page: FeedbackPage) => void) | undefined;
let filters: Partial<IssueFilters> = {};
const listeners = new Set<() => void>();
export function installFeedbackNavigation(callback: (page: FeedbackPage) => void) {
  navigate = callback;
  return () => { if (navigate===callback) navigate=undefined; };
}
export function openFeedbackIssues(patch: Partial<IssueFilters>) {
  updateFeedbackFilters(patch);
  navigate?.('issues');
}
export function updateFeedbackFilters(patch: Partial<IssueFilters>) {
  filters = { ...filters, ...patch };
  for (const notify of listeners) notify();
}
export function useFeedbackFilters() {
  return useSyncExternalStore(notify=>{listeners.add(notify);return()=>{listeners.delete(notify);};},()=>filters,()=>filters);
}
