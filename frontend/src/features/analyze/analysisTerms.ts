/**
 * The Analyze screen's glossary: one wording for each term a reader may not know, shared by the
 * totals panel's hover help and the breakdown tables' header tooltips so the two never explain the
 * same number differently.
 */

export const TERM_HELP = {
  scheduled:
    "Every request the timeline called for in the selection: the ones actually sent plus the ones dropped. The 100% that the other shares are measured against.",
  sent: "Requests the load generator actually sent and got an answer (or a timeout) for. Every rate and latency on this screen is computed over these.",
  succeeded: "Sent requests that the server answered as expected (2xx).",
  failed: "Sent requests that failed: an unexpected HTTP status, or no response at all (timeout, refused connection). The share is the error rate — failed out of sent.",
  dropped:
    "Requests the schedule called for that the load generator never sent, because none of its workers (k6 VUs) was free at that moment. Not counted in Sent, rates or latencies — a high share means the generator, not necessarily the server, was the bottleneck.",
  meanThroughput: "Sent requests divided by the active window — from the first request sent to the last response received in the selection.",
  peakThroughput: "The most requests completed within any single second.",
  p25: "25th percentile: a quarter of the requests were at least this fast. With p75 it bounds the box — the middle half of all requests.",
  p50: "Median (50th percentile): half of the requests were at least this fast, half slower. The typical request.",
  p75: "75th percentile: three quarters of the requests were at least this fast.",
  p95: "95th percentile: 95 of every 100 requests were at least this fast; 1 in 20 was slower.",
  p99: "99th percentile: 99 of every 100 requests were at least this fast; 1 in 100 was slower. The tail users notice.",
  box: "The box spans p25 to p75: the middle half of all requests fell inside it. A wide box means inconsistent latency.",
  whisker: "The thin line runs from the fastest (min) to the slowest (max) single request.",
  mean: "Arithmetic average latency — pulled upwards by slow outliers, so usually above the median.",
} as const;

export type Term = keyof typeof TERM_HELP;
