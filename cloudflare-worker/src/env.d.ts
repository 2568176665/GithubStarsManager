interface Env {
  GITHUB_TOKEN?: string;
  /** Shared secret required by every /api route except health and avatar. */
  API_SECRET?: string;
  /** Optional single allowed browser origin for cross-origin deployments. */
  ALLOWED_ORIGIN?: string;
}
